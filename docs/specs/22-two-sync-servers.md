# Spec: two sync servers linked by Redis (task 22, bonus)

Decision 16: Redis is used only for this link, and the live site runs two servers only if every check passes. Postgres stays the only copy of every board; Redis carries live messages and keeps nothing.

## Switching it on
- `REDIS_URL` set: the sync server links through Redis. Empty (the default): no Redis connection, no catch-up, no lock. The server works exactly as before.
- `SYNC_SERVER_NAME` (default `sync-<port>`) is shown by `GET /sync/health` (`{ status, server, redis: 'off' | 'up' | 'down' }`) and by an `x-sync-server` header on every answer, so a demo can show which server a browser or a call reached.
- `SYNC_CATCHUP_MS` (default 2000): how often a linked server re-reads its open boards from Postgres.
- Development: `npm run redis` starts a local `redis-server` with no Docker (see "Local Redis"), and `npm run dev:sync2` starts a second sync server on `SYNC2_PORT` (default `SYNC_PORT + 1`). `WEB_SYNC=2` points a web dev server at the second one.
- Live setup: `COMPOSE_PROFILES=two-sync` adds `redis` and `sync2` services, and `SYNC_UPSTREAMS="sync:4000 sync2:4000"` makes Caddy share boards between both, skipping one that fails `/sync/health`.

## Messages (`apps/sync/src/link.ts`)
One channel per board, `mirro:board:<boardId>`. A server subscribes while it has the board open. Messages are binary (lib0):
| Type | Fields | Meaning |
|---|---|---|
| update | sender, seq, rowId, data | a Yjs update this server has **already saved** as `board_updates` row `rowId` |
| awareness | sender, data | cursor changes of this server's connections |
| hello | sender | "I just opened this board": other servers answer with their connections' cursors |

`sender` is random per open copy of a board, so a server ignores its own messages. `seq` counts the updates one copy has published.

## Rules and how they are met
- **Saved once.** An edit is saved by the server that received it, and published only after the insert. Changes that arrive from Redis or from Postgres are applied with the origin `REMOTE`, which is never saved and never published again.
- **Redis can lose messages.** A copy notices a loss three ways: a gap in a sender's `seq`; Yjs holding an update whose earlier changes never arrived (`pendingStructs`); and the periodic catch-up, which also finds a lost *last* message. After Redis comes back, every open board catches up and says hello.
- **Catch-up** (`BoardDoc.catchUp`) reads the newest snapshot id and the list of `board_updates` ids of the board, then loads only what this copy has not seen (a new snapshot and/or the missing rows) and applies it in one `REMOTE` transaction. It compares sets of ids, not "the largest id", because ids are given out before commit and can commit out of order. If a compaction removed some rows between the two reads, it tries again (they are in the new snapshot). Concurrent callers share one run; a caller that arrives during a run waits for the next full run, so it sees everything committed before it asked.
- **No old answers.** With a link, `DocManager.get` runs a catch-up before handing out a board. Every REST call (objects, versions, restore, AI runs), every new WebSocket connection and every internal AI call goes through `get`, so a `GET` on server B already includes a `POST` that server A confirmed.
- **Redis down.** Publishing fails at once (no offline queue); edits are still saved. Clients on different servers still converge through the periodic catch-up. ioredis reconnects by itself, and `/sync/health` shows `down` until it does. A server also starts while Redis is down.
- **Compaction** already takes `pg_advisory_xact_lock` per board (task 19), so two servers never compact one board at once. Each copy keeps its own document and deletes only rows it read, so neither loses anything.
- **Restore** is an ordinary edit (task 19), saved by the server that ran it and published like any edit.
- **AI results.** Apply and undo take a Postgres advisory lock per run (`ai:<runId>`) and catch up inside it. A second apply of the same run on the other server waits, then sees the first in the board and answers `duplicate`; a second undo answers 409.
- **Tickets** are rows in Postgres, so a ticket made on one server can be used once on any server. **Comments** use `LISTEN/NOTIFY`, which every server receives. **Role changes** are read from Postgres by each server's re-check timer.
- **Cursors** travel as awareness messages. A server that opens a board asks for the others' cursors (hello). A cursor leaves when its connection closes on its server; if a whole server dies, its cursors disappear after the 30-second awareness timeout.

## Local Redis without Docker (`apps/sync/src/redis-server.ts`)
`npm run redis` (port from `REDIS_PORT`, else the port in `REDIS_URL`, else 6379) looks for a `redis-server` in this order: `REDIS_SERVER_BIN`, the `PATH`, then `.redis/tools/redis-server.exe`. On Windows, if none is found, it downloads Microsoft's Windows build of Redis 3.0 from nuget.org (`redis-64` 3.0.503, checked against a fixed SHA-256) into `.redis/` (git-ignored). Pub/sub is all this link needs, and that build supports it. On Linux and macOS, install `redis-server` with the package manager. Redis runs with no disk files (`--save '' --appendonly no`), bound to 127.0.0.1.

## Tests (`apps/sync/src/two-servers.e2e.ts`)
Two servers in the test process, a third as a child process, and a real `redis-server` the test starts and stops. Skipped (with a message) when no `redis-server` can be found; `REDIS_TESTS_REQUIRED=1` (CI) turns the skip into a failure.
- Health and the `x-sync-server` header.
- 12 browsers split 6/6 plus 300 API calls to either server: every client and both servers end with the same objects, and no edit is stored twice.
- 40 rounds of a write on one server and an immediate read and `PATCH` on the other, while live messages for that board are dropped (so the read's catch-up is what is tested).
- A ticket made on A works once on B and is then refused on A.
- Cursors cross servers, reach a browser that opens the board later, and leave on disconnect.
- A demoted user on B cannot edit; a removed user is disconnected.
- A comment reaches browsers on both servers.
- One AI run sent to both servers four times is applied once; two undos on two servers give 200 and 409.
- Compaction on B waits for A's compaction to commit; a restore on B reaches a browser on A.
- Redis stopped during constant edits on both servers: saving continues, health says `down`, browsers still converge; Redis started again: health says `up`, live messages flow again, nothing is lost or stored twice.
- A server process killed with `SIGKILL`: every confirmed edit is on the other servers, and its browsers, moved to another server with their unsent edits, lose nothing.

All earlier sync tests also run with `REDIS_URL` set; CI runs the sync suite once without and once with it.

## Known limits
- Each server counts only its own writes for "compact every 500 updates"; the 10-minute and idle compactions still cover the rest.
- A server reads open boards every `SYNC_CATCHUP_MS`, a small query per open board even when nothing changed.
- If a restore's "after" snapshot is taken by the other server's compaction first, the restore answers `version: null`. Nothing is lost; the version list shows the restored state.
- Long-lived WebSocket connections stay on the server they first reached; only new connections are shared out.
