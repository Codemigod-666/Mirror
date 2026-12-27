# Mirro architecture

> **Status (27 Dec 2026).** Everything here describes code that is on `main` and runs on the live site.
> Why things are done this way is in [`docs/DECISIONS.md`](docs/DECISIONS.md).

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
          | comments, AI jobs, board_updates (Yjs changes, in order),     |
          | board_snapshots (whole boards = versions)                     |
          +---------------------------------------------------------------+
                        ^ takes jobs                ^
                        |                           | saves AI results
          +---------------------------+   +-------------------------------+
          | ai-worker: Groq, then     |-->| sync, POST /internal/ai/apply |
          | Gemini as the backup      |   | (never routed by Caddy)       |
          +---------------------------+   +-------------------------------+
```
The live site runs two sync servers linked by Redis (see below).

| Part | Built | Code |
|---|---|---|
| Web app: login, sign up, workspaces, boards, share dialog, join, "Shared with me" | Built | `apps/web/src` |
| Canvas on the board page: tldraw bound to the board's Yjs document, cursors, comments, history and AI panels | Built | `apps/web/src/canvas`, `apps/web/src/pages/BoardPage.tsx` |
| API | Built | `apps/api/src` |
| Sync server | Built | `apps/sync/src` |
| Postgres tables | Built | `apps/api/migrations` |
| Caddy and Docker Compose | Built | `deploy/`, `docker-compose.prod.yml`, `Dockerfile` |
| Background AI worker: Groq first, Gemini as the backup, a mock in tests | Built | `apps/ai-worker/src` |
| Redis link between sync servers | Built (bonus), on when `REDIS_URL` is set, as on the live site | `apps/sync/src/link.ts`, `apps/sync/src/docs.ts` |

**Web app styling.** `apps/web/src/theme.css` holds the design tokens and component styles and loads after the older `styles.css`. Its base element rules skip everything inside `.canvas` (`:not(:where(.canvas *))`), so the canvas library keeps its own look. Shared pieces are in `src/ui.tsx` (loading, error, role chip, avatar) and `src/icons.tsx`. The rules are written down in `apps/web/DESIGN.md`.

The API and the sync server share the same database and the same `JWT_SECRET`. They do not call each other. The AI worker reads and updates AI jobs in the same database, and calls the sync server's `/internal/*` routes with `INTERNAL_SECRET`; Caddy never routes `/internal/*`.

## Data model

```
users --< workspace_members >-- workspaces --< boards --< board_members >-- users
                                                 |
      +------------------+---------------+-------+-------+----------------+
      v                  v               v               v                v
 board_updates    board_snapshots   share_links      comments         ai_jobs
 (Yjs changes)    (= versions)                    --< notifications
```

| Table | Holds |
|---|---|
| `users` | Email, name, password hash (bcrypt) |
| `workspaces`, `workspace_members` | A team, and each person's role in it |
| `boards`, `board_members` | A board in a workspace, and roles given for that board only |
| `share_links` | Secret token, board, role (never owner), optional expiry |
| `board_updates` | Every saved Yjs change that is not in a snapshot yet, in order, with its author |
| `board_snapshots` | The whole Yjs state at one moment, with authors and `restored_from`. Each row is a version |
| `sync_tickets` | Hashes of the one-time tickets for live connections |
| `comments`, `notifications` | Threads on an object (`object_id` is the Yjs id), and one row per mention |
| `ai_jobs`, `ai_usage` | The AI job queue with progress and result, and the runs per person per day |

What is drawn on a board has no table of its own. It lives in the Yjs document: `objects` (id to fields) and `ai_runs` (what each AI run created and changed). The tables are created by `apps/api/migrations`.

## Roles and permissions (Built)
- Four roles with ranks: viewer 1, commenter 2, editor 3, owner 4. An action is allowed when the user's rank is at least the action's minimum.
- `getBoardRole(user, board)` reads the board role first, then the workspace role. The same query is in `apps/api/src/rbac.ts` and `apps/sync/src/config.ts`.
- The JWT only holds the user id. The role is read from the database on every API request and every test-hook call, so a role change applies at once without logging in again.
- A user with no access gets 404, so they cannot tell that the board exists. A role that is too low gets 403.
- An open WebSocket reads its role again every 3 seconds (`SYNC_REVALIDATE_MS`). A demoted user's edits are then dropped, and a removed user is disconnected with close code 4403.
- Joining by share link uses one `insert ... on conflict do update` that only ever raises a role, so two links opened at the same moment never end with the lower role.

## Live editing and how conflicts are resolved (Built)
**The board data is a Yjs document.** It is the single truth for browsers, the test hooks and the AI. Inside it, `doc.getMap('objects')` maps each object id to a `Y.Map` of flat fields: `type, x, y, w, h, text`, optionally `color, fromId, toId, parentId`, and the look (line, fill, font, order and so on, stored only when it is not the default).

Yjs is a CRDT: every copy of the document that has received the same changes ends in the same state, whatever the order the changes arrived in. For Mirro that means:

| Two people at the same time... | Result |
|---|---|
| create objects | Both stay. Ids are random UUIDs, so they never collide |
| change different fields of one object (one moves it, one edits its text) | Both changes stay |
| change the same field of one object | One value wins on every copy. Yjs picks the winner the same way everywhere |
| one deletes an object, the other edits it | The delete wins |

The server does not lock or merge anything itself. It applies each update to its copy of the document and forwards it.

**Message flow.** The WebSocket speaks the standard `y-websocket` protocol (`apps/sync/src/server.ts`):
1. The client asks the sync server for a ticket (`/sync/<boardId>/ticket`), which works once and only for a short time, and connects to `/sync/<boardId>` with it. The login token is never in the address. The server checks the ticket and the role before the connection is accepted.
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

**Snapshots and compaction (Built).** A snapshot is the whole Yjs state of a board in one `board_snapshots` row. A board opens from its newest snapshot plus the updates saved after it.
- Compaction runs in one transaction: take a lock for the board, read the newest snapshot and the stored updates, merge them, insert the new snapshot, delete exactly the updates that were read. It never touches the open document, so people keep editing, and an update written meanwhile stays. A crash halfway changes nothing.
- It runs after 500 stored updates, after 10 minutes with changes, when a board is closed, when someone saves a version, and around a restore.

**Version history and restore (Built).** Every snapshot is a version. A restore first saves the board as it is, then changes the live objects until they equal the old version, as one normal edit. So everyone sees it live, nobody is disconnected, history is never deleted, and a restore can itself be reversed.

**Offline work (Built).** The browser has a full copy of the document, so drawing goes on without a connection. Unsent edits are also kept in the browser's storage and survive closing the tab. They are sent and merged after reconnecting. If the person may no longer edit by then, the edits are given up with a message.

## How AI edits stay undoable for everyone (Built)
Details are in `docs/specs/21-ai-server.md`.
1. An editor starts an AI run. The API checks the daily limits (counted in `ai_usage`, which survives board deletes) and inserts a row in `ai_jobs` (decision 4). The worker (`apps/ai-worker`) claims it with a lease that a heartbeat renews, so a crashed worker's job is picked up again. People keep working.
2. The worker sends the result to the sync server through `POST /internal/ai/apply`, which is not public. The sync server applies it to the board document as one edit (decision 5), so the result still arrives if the person who asked has closed the page. A repeated apply of the same run changes nothing, and a worker that has lost its lease stops before it applies.
3. Each AI run is recorded **inside the board document** (`doc.getMap('ai_runs')`), with the ids it created and the old values of what it changed (decision 6). Because the record is part of the shared document, every editor sees it, also after a reload. Restoring a version changes only the objects, not this record.
4. "Undo AI result" (`POST /api/boards/:id/ai-runs/:runId/undo`) removes what the run created and puts back what it changed, **except anything a person has edited since**, which stays (decision 7). Undo never destroys someone's later work.
5. Groq is asked first. If it fails, is too slow or answers something unusable, Gemini is asked. If both fail, nothing is applied and the job ends as failed with a message.
6. Notes are sent to the AI as data, apart from the instructions, and only a checked list of groups, shapes or text can reach the board.

**"Critique my design"** uses the same job queue, but its result is comments. The worker saves them in Postgres in the same transaction that marks the job done, so a job that runs twice comments once, and the sync servers show them live. They carry `by_ai` and the job id. Undo deletes them, except those with a reply.

Comments live in Postgres, not in the board document, and new ones are pushed through the live connection (decision 9). The browser loads the list from the API and again after every reconnect, and applies live messages in between.

## Two sync servers linked by Redis (Built, bonus, task 22)
The live site runs this way. It is on when `REDIS_URL` is set; then any sync server can serve any board (details in [`docs/specs/22-two-sync-servers.md`](docs/specs/22-two-sync-servers.md)).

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
- Caddy (`SYNC_UPSTREAMS`) shares connections between the servers and skips one that fails `/sync/health`; the Compose profile `two-sync` adds `redis` and `sync2`. Tested on the live server: one sync server was killed and Redis restarted while 8 clients edited. No confirmed edit was lost, and clients were back within 4 seconds. API calls that were on their way to the killed server at that moment failed.

## Trade-offs

| Choice | What we gain | What it costs |
|---|---|---|
| Yjs document as the only truth for board content | Edits and offline work merge without a lock or a central order | Board content cannot be searched with SQL; two people changing the same field get one winner |
| Ready-made canvas library (tldraw) with our own light shapes | A complete canvas in days; 2,000 objects open fast | A licence key, a large download, and our own code to keep both kinds of shapes alike |
| Everything saved in Postgres, also snapshots and AI jobs | One place to back up; an AI result and its "done" mark are saved together | Postgres is the single point of failure; a file store and a queue would scale further |
| Redis only passes messages on | Losing Redis loses no edit | Each server re-reads open boards from Postgres every 2 seconds |
| Roles read from the database on every request | A role change works at once, without a new login | One more query per request; open connections notice within 3 seconds |
| AI in a separate worker, applied as one edit | A slow or failing AI never blocks drawing; one undo removes the result | The result comes seconds later, and the board may have changed since the AI read it |
| Free AI providers, one as the backup of the other | No cost, and one can fail | Daily limits per person and for the site |
| One small server with two sync servers on it | Cheap, and one sync process can die | Not safe against the loss of the machine; about 50 active people is the limit |

## Known limits
These are true of the code on `main` today.
- **What a board cannot hold:** freehand drawing, pictures, rich text, groups, locks and turned shapes. Their tools are removed. A frame does not clip what is on it; moving it takes along the shapes whose centre lies on it.
- **Load time depends on the computer.** Browsers draw 2,000 objects themselves. Measured on the live site with an empty cache on one laptop: 1.7 to 1.9 s until complete. The same laptop needed over 4 s at times with the version before.
- **One sync server unless Redis is on.** Without `REDIS_URL` each board lives in the memory of one process. With it (task 22), several servers can share boards. Each server then counts only its own writes toward "compact every 500 updates", re-reads each open board from Postgres every 2 seconds, and keeps an open WebSocket on the server it first reached. The cursors of a server that dies stay visible for up to 30 seconds.
- **Role checks on open connections run every 3 seconds.** A demoted editor can still change the board for up to that long.
- **Dropped edits are silent.** When a viewer's client sends a change, the server ignores it without an error. The canvas makes the board read-only for them, so this only affects modified clients.
- **Text is one field.** If two people edit the text of the same object at the same moment, one whole text wins. Characters are not merged. To avoid this, the canvas lets one person type in a shape at a time and shows who; two people who start in the same instant can still both get in.
- **Logging out only forgets the token in the browser.** The token stays valid until it expires after 7 days.
- **Invites need an existing account.** There is no email.
- **Live edits are not checked.** The input rules (the six types, number ranges, 5,000 characters of text, 20,000 objects per board) apply only to the test hooks. An editor's change over the WebSocket is applied as it is; the only limit there is 16 MB per message. The canvas therefore cleans every object before drawing it (`cleanObject` in `apps/web/src/canvas/doc.ts`) and skips what it cannot draw.
- **One machine.** The live site is one server with a daily database backup. If the machine itself stops, the site is down until it is back.
