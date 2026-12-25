# Mirro architecture

> **Status (24 Dec 2026).** Sections marked **Built** describe code merged on `main`.
> Sections marked **Planned** describe what is decided in [`docs/DECISIONS.md`](docs/DECISIONS.md) but not built yet.
> The browser below is the React app with the tldraw canvas (task 06 part 1), or any other Yjs client, such as the tests.

## The parts

```
                         Browser (React app + tldraw canvas)
                    HTTPS  |                         | WSS /sync/<boardId>
                           v                         v
                 +---------------------------------------------+
                 |  Caddy: HTTPS, serves the web app and routes |
                 |  /api/boards/*/objects*, /sync/*  -> sync    |
                 |  other /api/*                     -> api     |
                 +---------------------------------------------+
                        |                           |
                        v                           v
          +---------------------------+   +-------------------------------+
          | api (Fastify, port 3000)  |   | sync (Fastify + ws, port 4000)|
          | accounts, workspaces,     |   | one Yjs document per board,   |
          | boards, roles, share      |   | live updates and cursors,     |
          | links, test session hook  |   | object test hooks             |
          +---------------------------+   +-------------------------------+
                        |                           |
                        v                           v
          +---------------------------------------------------------------+
          | Postgres 16: users, workspaces, members, boards, share links, |
          | board_updates (every Yjs change, in order)                     |
          +---------------------------------------------------------------+
```

| Part | Built | Code |
|---|---|---|
| Web app: login, sign up, workspaces, boards, share dialog, join, "Shared with me" | Built | `apps/web/src` |
| Canvas on the board page: tldraw bound to the board's Yjs document | Built (task 06 part 1); cursors, undo tests and `#token=` in part 2 | `apps/web/src/canvas`, `apps/web/src/pages/BoardPage.tsx` |
| API | Built | `apps/api/src` |
| Sync server | Built | `apps/sync/src` |
| Postgres tables | Built | `apps/api/migrations` |
| Caddy and Docker Compose | Built | `deploy/`, `docker-compose.prod.yml`, `Dockerfile` |
| Background AI worker | Built, mock AI only (task 21); real providers planned (task 09) | `apps/ai-worker/src` |
| Redis link between sync servers | Built, bonus, off unless `REDIS_URL` is set (task 22) | `apps/sync/src/link.ts`, `apps/sync/src/docs.ts` |

**Web app styling.** `apps/web/src/theme.css` holds the design tokens and component styles and loads after the older `styles.css`. Its base element rules skip everything inside `.canvas` (`:not(:where(.canvas *))`), so the canvas library keeps its own look. Shared pieces are in `src/ui.tsx` (loading, error, role chip, avatar) and `src/icons.tsx`. The rules are written down in `apps/web/DESIGN.md`.

The API and the sync server share the same database and the same `JWT_SECRET`. They do not call each other. The AI worker reads and updates AI jobs in the same database, and calls the sync server's `/internal/*` routes with `INTERNAL_SECRET`; Caddy never routes `/internal/*`.

## Roles and permissions (Built)
- Four roles with ranks: viewer 1, commenter 2, editor 3, owner 4. An action is allowed when the user's rank is at least the action's minimum.
- `getBoardRole(user, board)` reads the board role first, then the workspace role. The same query is in `apps/api/src/rbac.ts` and `apps/sync/src/config.ts`.
- The JWT only holds the user id. The role is read from the database on every API request and every test-hook call, so a role change applies at once without logging in again.
- A user with no access gets 404, so they cannot tell that the board exists. A role that is too low gets 403.
- An open WebSocket reads its role again every 3 seconds (`SYNC_REVALIDATE_MS`). A demoted user's edits are then dropped, and a removed user is disconnected with close code 4403.
- Joining by share link uses one `insert ... on conflict do update` that only ever raises a role, so two links opened at the same moment never end with the lower role.

## Live editing and how conflicts are resolved (Built)
**The board data is a Yjs document.** It is the single truth for browsers, the test hooks and, later, the AI. Inside it, `doc.getMap('objects')` maps each object id to a `Y.Map` of flat fields: `type, x, y, w, h, text` and optionally `color, fromId, toId, parentId`.

Yjs is a CRDT: every copy of the document that has received the same changes ends in the same state, whatever the order the changes arrived in. For Mirro that means:

| Two people at the same time... | Result |
|---|---|
| create objects | Both stay. Ids are random UUIDs, so they never collide |
| change different fields of one object (one moves it, one edits its text) | Both changes stay |
| change the same field of one object | One value wins on every copy. Yjs picks the winner the same way everywhere |
| one deletes an object, the other edits it | The delete wins |

The server does not lock or merge anything itself. It applies each update to its copy of the document and forwards it.

**Message flow.** The WebSocket speaks the standard `y-websocket` protocol (`apps/sync/src/server.ts`):
1. The client connects to `/sync/<boardId>?token=<jwt>`. The server checks the token and the role before the connection is accepted (401, 404 or 400 otherwise).
2. The server sends its state vector and asks for anything the client has that it does not. The client does the same. Changes the client made while it was offline are sent in this step and merged.
3. After that, every change from any client or test hook is saved and sent to every other connection on that board.
4. Cursor positions and names travel as Yjs awareness messages. They are not saved.

Edits from viewers and commenters are dropped on the server. They can still read the board and share their cursor.

**Test hooks.** `GET`, `POST` and `PATCH /api/boards/{id}/objects` change the same Yjs document as the browsers, so a hook change appears live and a live change appears in the hook. Input is checked with Zod: the six types, finite numbers within limits, text up to 5,000 characters, unknown fields ignored, a negative size only for connectors, and at most 20,000 objects per board.

## How updates and snapshots are stored

**Updates (Built).** Every Yjs change is appended as one row in `board_updates (id bigserial, board_id, data bytea)`. Writes for one board run one after another, in order.
- A test-hook call answers only after its change is saved, so a confirmed edit survives a crash.
- A WebSocket edit is saved in the background. If the server stops before the write, the client still has the edit and sends it again when it reconnects (step 2 above).
- If a write fails, the board is dropped from memory and its connections are closed. Clients reconnect to a fresh copy loaded from the database, and send again whatever was lost.
- To open a board, the server reads all its rows in order and applies them. A board stays in memory while anyone uses it, and is dropped 30 seconds after the last user leaves.

**Snapshots and compaction (Planned, tasks 07 and 19).** Decision 3: snapshots are stored in Postgres, not in a separate file store. Today nothing is compacted, so a board with a long history opens more slowly (see Known limits).

**Version history and restore (Planned).** Decision 8: restoring a version is a new edit that changes the board back. History is never deleted, so a restore is live for everyone and can itself be reversed.

## How AI edits stay undoable for everyone (Built with a mock AI, task 21; screens and real providers planned, tasks 03 and 09)
The design from `docs/DECISIONS.md`, as built (details in `docs/specs/21-ai-server.md`):
1. An editor starts an AI run. The API checks the daily limits (counted in `ai_usage`, which survives board deletes) and inserts a row in `ai_jobs` (decision 4). The worker (`apps/ai-worker`) claims it with a lease that a heartbeat renews, so a crashed worker's job is picked up again. People keep working.
2. The worker sends the result to the sync server through `POST /internal/ai/apply`, which is not public. The sync server applies it to the board document as one edit (decision 5), so the result still arrives if the person who asked has closed the page. A repeated apply of the same run changes nothing, and a worker that has lost its lease stops before it applies.
3. Each AI run is recorded **inside the board document** (`doc.getMap('ai_runs')`), with the ids it created and the old values of what it changed (decision 6). Because the record is part of the shared document, every editor sees it, also after a reload. Restoring a version changes only the objects, not this record.
4. "Undo AI result" (`POST /api/boards/:id/ai-runs/:runId/undo`) removes what the run created and puts back what it changed, **except anything a person has edited since**, which stays (decision 7). Undo never destroys someone's later work.
5. If the AI fails, nothing is applied and the job ends as failed with a message.

Comments live in Postgres, not in the board document, and new ones are pushed through the live connection (decision 9). The browser loads the list from the API and again after every reconnect, and applies live messages in between.

## Two sync servers linked by Redis (Built, bonus, task 22)
Off unless `REDIS_URL` is set; then any sync server can serve any board (details in [`docs/specs/22-two-sync-servers.md`](docs/specs/22-two-sync-servers.md)).

```
  browsers on server A          browsers on server B
          |                              |
   +-------------+   Redis pub/sub   +-------------+
   |  sync A     |<----------------->|  sync B     |   channel mirro:board:<id>:
   |  Yjs copy   |  (live, may lose) |  Yjs copy   |   saved updates, cursors, hello
   +-------------+                   +-------------+
          |  save, then publish             |  catch-up: read rows this copy has not seen
          v                                 v
   +---------------------------------------------------+
   | Postgres: board_updates, board_snapshots (truth)   |
   +---------------------------------------------------+
```

- **Saved once, then published.** The server that receives an edit saves it and then publishes it. The other server applies it with the origin `REMOTE`, which is never saved or published again.
- **Postgres repairs what Redis loses.** A gap in a sender's message numbers, a Yjs update that waits for missing earlier changes, a timer (`SYNC_CATCHUP_MS`, 2 s) and a Redis reconnect all start a catch-up, which reads the board's row ids and applies the rows (or the new snapshot) this copy has not seen.
- **No old answers.** Before a linked server uses a board for any call or new connection, it catches up, so a read on one server includes every write another server has already confirmed.
- **Locks in Postgres.** Compaction holds a per-board advisory lock; AI apply and undo hold a per-run one.
- **Already shared through Postgres:** tickets, comments (`LISTEN/NOTIFY`) and roles.
- Caddy (`SYNC_UPSTREAMS`) shares connections between the servers and skips one that fails `/sync/health`; the Compose profile `two-sync` adds `redis` and `sync2`. The live site stays on one server unless every check passes (decision 16).

## Known limits
These are true of the code on `main` today.
- **Canvas mapping limits.** A sticky is a tldraw note, which is always drawn square; a non-square size is kept but drawn square. Frames do not hold shapes on the canvas: a shape dropped on a frame stays on the page (drawn above the frame, not clipped), so moving a frame does not move what is on it. Draw, highlighter and line tools are removed because the document cannot hold them.
- **The login token is in the WebSocket address** (`?token=`), so it can end up in proxy logs. Task 17 replaces it with a short-lived ticket.
- **No compaction.** `board_updates` grows with every change, and opening a board replays every row. The "2,000 objects in under 2 seconds" target is not measured yet.
- **One sync server unless Redis is on.** Without `REDIS_URL` each board lives in the memory of one process. With it (task 22), several servers can share boards. Each server then counts only its own writes toward "compact every 500 updates", re-reads each open board from Postgres every 2 seconds, and keeps an open WebSocket on the server it first reached. The cursors of a server that dies stay visible for up to 30 seconds.
- **Role checks on open connections run every 3 seconds.** A demoted editor can still change the board for up to that long.
- **Dropped edits are silent.** When a viewer's client sends a change, the server ignores it without an error. The canvas makes the board read-only for them, so this only affects modified clients.
- **Text is one field.** If two people edit the text of the same object at the same moment, one whole text wins. Characters are not merged.
- **Logging out only forgets the token in the browser.** The token stays valid until it expires after 7 days.
- **Invites need an existing account.** There is no email.
- **Live edits are not checked.** The input rules (the six types, number ranges, 5,000 characters of text, 20,000 objects per board) apply only to the test hooks. An editor's change over the WebSocket is applied as it is; the only limit there is 16 MB per message. The canvas therefore cleans every object before drawing it (`cleanObject` in `apps/web/src/canvas/doc.ts`) and skips what it cannot draw.
- **Tests do not run on GitHub yet** (task 23).
