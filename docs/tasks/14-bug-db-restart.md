---
id: 14
title: The API crashes when the database restarts
type: bug
status: ready
depends_on: [01]
target: 24 Dec, midday
spec: H4
---

# 14 The API crashes when the database restarts

**Found in a crash test with Docker.** When Postgres restarts, the API process exits. Docker starts it again, but a sync server with the same problem would disconnect everyone on every board.

**Likely cause:** the connection pool in `db.ts` has no `error` listener, so a lost idle connection stops the process.

**Expected:** log the error, keep running and reconnect on the next query. Task 04 must handle this in the sync server too.

## Done when
- A test ends the pool's idle connections from the database side (`pg_terminate_backend`), and the same process then answers `/api/health` with 200.
