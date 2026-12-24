# Spec: AI jobs, server part with the mock AI (task 21)

Server only. No screens, and no real AI provider (those come in task 09). Follows decisions 4, 5, 6, 7 and 10.

## Parts
- **API** (`apps/api`) creates jobs and enforces the daily limits. It only writes the `ai_jobs` and `ai_usage` tables.
- **AI worker** (`apps/ai-worker`, new) takes jobs from Postgres, asks the AI, checks the reply, lays the result out and sends it to sync.
- **Sync** (`apps/sync`) applies a result as one edit, keeps the run record in the board document, lists runs and undoes them.

## Data: `ai_jobs` and `ai_usage` (migration `005_ai_jobs.sql`)
`ai_usage`: `day, user_id, runs`, primary key `(day, user_id)`, no foreign keys.

`ai_jobs`:
`id, board_id, user_id, kind (cluster|diagram|summary), input jsonb, status (queued|running|done|failed), progress 0-100, stage, attempts, run_after, locked_until, error, result jsonb, created_at, updated_at, finished_at`.

## API routes
| Route | Who | Result |
|---|---|---|
| `POST /api/boards/:id/ai/jobs` | editor+ | 202 `{ job }` |
| `GET /api/boards/:id/ai/jobs` | viewer+ | the last 20 jobs |
| `GET /api/boards/:id/ai/jobs/:jobId` | viewer+ | `{ job }`; 404 for a bad id or another board's job |

Body of `POST`:
- `{ "kind": "cluster", "noteIds": [...] }`: 2 to 200 ids; repeated ids are removed.
- `{ "kind": "diagram", "prompt": "..." }`: 3 to 1000 characters.
- `{ "kind": "summary" }`.

Bad body: 400. A job has `status`, `progress`, `stage` (for example "asking the AI"), `error` (a plain sentence) and `result` (`{ runId, created, moved }`).

## Daily limits
- `AI_USER_DAILY_LIMIT` (default 20) jobs per person and `AI_SITE_DAILY_LIMIT` (default 200) for the whole site, per UTC day.
- Every created job counts, also failed ones, so a broken AI cannot be retried without end.
- Use is counted in `ai_usage (day, user_id, runs)`, not by counting `ai_jobs` rows. Jobs are deleted with their board, so counting them would give runs back when a board is deleted. `ai_usage` has no foreign keys, so no delete anywhere lowers it.
- The check, the job insert and the `ai_usage` increase run in one transaction under a Postgres advisory lock, so parallel requests cannot go over the limit.
- Over a limit: 429 `{ error, limit: "user" | "site" }`.

## Worker
- **Claiming:** `update ... where id = (select ... for update skip locked)` takes the oldest job that is queued and due, or running with an expired lease. It adds 1 to `attempts` and sets `locked_until = now() + AI_LEASE_MS`.
- **Lease:** each step and a heartbeat (every lease/3) renew `locked_until`. If the worker dies, the lease runs out and another worker takes the job.
- **Fencing:** every write checks `id`, `attempts` and `status = 'running'`. A worker whose job was taken over can no longer change it.
- **Lost lease:** if a heartbeat's fenced update finds no row, another worker owns the job. The worker stops the AI call, does not call apply, and writes nothing more.
- **Steps (progress):** reading the board (10), asking the AI (30), checking the answer (60), placing the result (80), adding it to the board (90), applied (95), done (100).
- **Exactly once on the board:** the run id is the job id. Sync stores the run in the board, and a second apply with the same id does nothing and returns the same ids. So a worker that stops after applying but before marking the job done is safe.
- **Failures:**
  - Retried with a growing wait (`AI_RETRY_DELAY_MS * attempts`) up to `AI_MAX_ATTEMPTS` (3): the AI errors, the AI takes longer than `AI_TIMEOUT_MS`, the reply fails the checks, or sync cannot be reached.
  - Failed at once: fewer than two of the chosen sticky notes exist, nothing to summarise, the person who asked is no longer an editor (sync answers 403), or the job was claimed more than the maximum number of times.
  - The `error` is a short sentence for people, for example "The AI gave an answer we could not use. The board was not changed."
- **Health:** `GET /health` on `AI_WORKER_PORT` (4100). SIGTERM finishes the current job and stops.

## Provider
`AiProvider { name, run(task, signal) }`. Only `MockProvider` exists (`AI_PROVIDER=mock`), with no keys or network:
- Cluster: groups notes by their first word of three or more letters.
- Diagram: reads `A -> B -> C` chains separated by `,`, `;` or new lines. Names with data, store, cache or db become ellipses. Any other prompt gives Client -> API server -> Database.
- Summary: counts items; texts starting with todo, action or next become action items.

## Reply checks (`reply.ts`)
Each reply is checked with zod before it touches the board:
- Cluster: 1 to 12 groups, labels of up to 80 characters, only selected notes, and no note in two groups.
- Diagram: up to 30 nodes and 60 edges, unique ids, edges only between existing nodes, and no edge from a node to itself.
- Summary: up to 2000 characters and up to 15 action items.

## Layout (`layout.ts`, `@dagrejs/dagre`)
- Cluster: one frame per group, placed in a row starting at the notes' top-left corner. The notes are moved into a grid inside their frame and get the frame as parent.
- Diagram: dagre left-to-right layout inside a frame titled with the prompt. Connectors are attached to their shapes.
- Summary: a "Board summary" frame with a text and one sticky note per action item.
- New frames go 200 px right of everything on the board. All positions are board coordinates.

## Sync
- `POST /internal/ai/apply` and `GET /internal/boards/:id/objects` need the `x-internal-secret` header (`INTERNAL_SECRET`, compared in constant time). A wrong or missing secret, or an empty setting, gets 404. Caddy never routes `/internal`.
- Apply checks that the person who asked is still an editor (403 if not), checks the body (400), and writes all creates and updates in one Yjs transaction. It answers 409 if the edit is invalid or the board would go over its object limit. A repeated apply of the same run answers `duplicate` with the first apply's ids, and only after the first apply's write is saved in the database.
- **Run record** in the board document, map `ai_runs`: `{ id, kind, userId, createdAt, created: { id: fields }, changed: { id: { before, after } }, undone, undoneBy, undoneAt, undoResult }`.
- `GET /api/boards/:id/ai-runs` (viewer+) lists runs.
- `POST /api/boards/:id/ai-runs/:runId/undo` (editor+, any editor, not only the person who asked):
  - A created object is removed only if it is unchanged since the AI made it.
  - A moved object is put back only if all the fields the AI set still have the AI's values.
  - Anything a person edited since is kept. A removable object that a kept object still points to (parent, connector end) is also kept.
  - All of it is one edit. It answers 200 `{ removed, restored, kept }`, 404 for an unknown run, or 409 if the run was already undone.
- Caddy and the Vite proxy send `/api/boards/:id/ai-runs` to sync.

## Settings
`INTERNAL_SECRET` (sync and worker), `SYNC_INTERNAL_URL`, `AI_WORKER_PORT`, `AI_PROVIDER`, `AI_POLL_MS`, `AI_LEASE_MS`, `AI_TIMEOUT_MS`, `AI_MAX_ATTEMPTS`, `AI_RETRY_DELAY_MS`, `AI_USER_DAILY_LIMIT`, `AI_SITE_DAILY_LIMIT`. `docker-compose.prod.yml` has an `ai-worker` service with no public port.

## Tests
- API (`api.test.ts`, "AI jobs"): roles, bad input, the per-person limit with 8 parallel requests, the limit still holding after the board is deleted, and the site limit.
- Sync (`ai.test.ts`, `sync.test.ts` "AI results"): one-edit apply, duplicate apply, undo rules (edited objects kept, references kept), the secret, live apply seen by another client, a repeated apply that waits for the first one to be saved, undo by a second editor, and refusal for a non-editor.
- Worker (`worker.test.ts`, against the real sync server): the three features; undo by a second editor; an object edited before undo; a bad reply; AI errors and timeouts; lost edit rights; deleted notes; a crash after apply; a crash while waiting for the AI; a slow AI that keeps its lease; a lost lease before apply and during the AI call; and a job that keeps crashing.

## Assumptions (AI recommendations, not owner decisions)
- Limits count per UTC day and count every created job.
- Job progress and the runs list are visible to every board member.
- "Edited since" is checked per object, not per field.
- Children of a frame keep board coordinates.
