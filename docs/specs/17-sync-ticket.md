# Spec: keep the login token out of the live connection address (task 17)

## Problem
The browser opened `/sync/<board>?token=<login token>`. Addresses end up in proxy and server logs, and the login token works for 7 days. Separately, a refused WebSocket handshake (for example a bad `Sec-WebSocket-Key`) held the board document forever.

## API
`POST /sync/<boardId>/ticket` on the sync server, with `Authorization: Bearer <login token>` and no body.
- 200 `{ "ticket": "<43 random characters>" }`, `Cache-Control: no-store`.
- 401 no or bad token, 400 board id is not a UUID, 404 not a member (any role, viewer included, can get a ticket).
- The proxy already sends `/sync/*` to the sync server (Caddy and Vite), so no routing change.

## Live connection
`ws(s)://<host>/sync/<boardId>?ticket=<ticket>`.
- A ticket is for one user and one board, works once, and expires 30 seconds after it was issued (`config.ticketTtlMs`).
- Unknown, used, expired or other-board ticket: 401. Using a ticket for the wrong board also uses it up.
- A login token is no longer accepted in the address (`?token=` or `?ticket=<jwt>`): 401.
- The role is still read from the database when connecting, so a person removed after getting a ticket gets 404, and the 3-second recheck is unchanged.
- The object test hooks (`/api/boards/:id/objects`) keep `Authorization: Bearer`, unchanged.

## Data
Migration `003_sync_tickets.sql`: `sync_tickets(hash bytea primary key, user_id, board_id, expires_at)`. Only the SHA-256 of the ticket is stored. Using a ticket is one `delete ... returning`, so two connections cannot both use it, and it works with more than one sync server (task 22). Expired rows are deleted whenever a new ticket is issued.

## Client (for the canvas, task 06)
`y-websocket` reuses its address on reconnect, which would reuse the spent ticket. Create the provider with `connect: false`, then before every connect fetch a ticket, set `provider.params = { ticket }` and call `provider.connect()`. On `connection-close`, unless the user disconnected (`provider.shouldConnect` is false) or the server sent a 44xx close code, call `provider.disconnect()` and reconnect the same way after a growing delay. Ticket fetch failures (server down) retry with the same delay. `withTickets` in `apps/sync/src/sync.test.ts` is the reference version.

## Handshake leak
After the board is loaded, the upgrade handler listens for the socket closing. If the socket closes before the WebSocket is accepted, the board is released.

## Tests (`apps/sync/src/sync.test.ts`)
- Missing, empty, garbage and very long tickets: 401. Stranger cannot get a ticket (404), no token 401, bad id 400.
- Login token in `?token=`, in `?ticket=`, and with a Bearer header on the upgrade: 401.
- A ticket opens once, a second use is 401; a ticket for another board is 401 and used up; an expired ticket is 401; a member removed after getting a ticket gets 404.
- Three refused handshakes (bad `Sec-WebSocket-Key`) leave the board with no holders.
- A connected client reconnects by itself with new tickets after the server restarts, and an edit made while offline is saved.
