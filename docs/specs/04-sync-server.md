# Spec: sync server and object test hooks (task 04)

## Goal
One shared document per board. Browsers (WebSocket) and the test-hook REST calls change the same document, so everyone sees every change live.

## Decisions
- **New service `apps/sync`** (Fastify + `ws` + Yjs). The API (`apps/api`) keeps accounts, workspaces and roles.
- **Public address:** one address for everything. The reverse proxy sends `/api/boards/*/objects*` and `/sync/*` to the sync service (port 4000) and the rest of `/api/*` to the API (port 3000). The integration machine sets this up. In local development the browser app proxies the same paths.
- **Document layout (the contract with the canvas):** `doc.getMap('objects')` maps an object id to a `Y.Map` of flat fields: `type, x, y, w, h, text` and optionally `color, fromId, toId, parentId`. Flat fields mean any canvas library can be bridged to it, and two people changing different fields never conflict.
- **WebSocket:** `ws(s)://<host>/sync/<boardId>?ticket=<ticket>`. The browser cannot set headers on a WebSocket, so it first gets a one-time ticket from `POST /sync/<boardId>/ticket` with its login token (task 17, see `17-sync-ticket.md`). This works with the standard `y-websocket` client, with a fresh ticket set in `provider.params` before every connect. Live cursors and names use Yjs awareness.
- **Roles:** the role is read from the database when connecting and again every 3 seconds on every open connection (`SYNC_REVALIDATE_MS`). Viewers and commenters can read and see cursors, but their document changes are dropped by the server. A removed user is disconnected. A role change takes effect within that interval.
- **Saving:** every change is appended to `board_updates` (migration 002) in order. A REST call answers only after its change is saved, so a confirmed edit survives a crash. A board is loaded by replaying its updates. Snapshots, compaction and history come in task 07.
- **REST hooks** (Bearer token): `GET` needs viewer, `POST` and `PATCH` need editor. `POST` returns 201 `{id}`. Wrong or missing token is 401, a non-member is 404, a role that is too low is 403.
- **Input rules:** type must be one of the six, positions and sizes must be finite numbers within limits, text at most 5,000 characters, unknown fields are ignored (task 15), a negative w or h is allowed only for a connector (a line from (x, y) to (x + w, y + h)), `w` and `h` default to 100, a board holds at most 20,000 objects.

## Not in this task
Snapshots, compaction, history and restore (07). Several server instances (Redis pub/sub), which is not planned.

## Open for the integration machine
- Reverse proxy routes above, and starting `apps/sync` next to the API (`npm run dev:sync`, production: `npx tsx apps/sync/src/server.ts`).
- Run migration 002 (`npm run migrate`).
