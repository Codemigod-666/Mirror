---
id: 17
title: Keep the login token out of the live connection address
type: bug
status: ready
depends_on: [15]
target: 24 Dec, evening
spec: M1, H7
---

# 17 Keep the login token out of the live connection address

The browser opens `/sync/<board>?token=<login token>`. Addresses can end up in logs, and the token works for 7 days. Nothing logs it today, but fix this before the canvas depends on it.

- Add an authenticated call that returns a random ticket for one user and one board. It works once and expires after about 30 seconds.
- The live connection accepts only a ticket. The role still comes from the database when connecting.
- Every reconnect gets a new ticket, including after being offline.
- The object test hooks keep using `Authorization: Bearer`, unchanged.

Also fix a small leak in the same code: when the WebSocket handshake itself is refused (for example a bad `Sec-WebSocket-Key`), the board document is held and never released, so it stays in memory. Release it, and add a test.

## Done when
- Tests show that a used, expired or wrong-board ticket is refused, a login token in the address is refused, and a client reconnects by itself after the server restarts.
