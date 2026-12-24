---
id: 15
title: The sync server crashes when a connection drops, and refuses valid objects
type: bug
status: ready
depends_on: [04]
target: 24 Dec, midday
spec: M3, H4, section 4, T4
---

# 15 The sync server crashes when a connection drops, and refuses valid objects

**Do this first. Found while testing pull request 3.** The core passed: 12 clients and 300 API calls at once kept all 900 objects.

1. **Crash, affects every board.** Opening 200 WebSocket connections and dropping them within a few milliseconds stops the whole process with an unhandled socket `read` error. In the `upgrade` handler the raw socket has no `error` listener while the role and board are loading. Also stop if the socket has closed by the time loading ends.
2. **Database restart.** The pool in `apps/sync/src/config.ts` has no `error` listener, the same cause as task 14.
3. **Unknown fields give 400.** The brief lists fields as `"text", ...`, so test tools may send extra ones such as `fill`, or send the whole object back in `PATCH` with `id` and `type`. Accept these requests. Ignore fields we do not support, and never let `PATCH` change `id`.
4. **A connector pointing up or left gives 400.** With only x, y, w and h, a connector is a line from (x, y) to (x + w, y + h), so its w and h can be negative. Other types keep the minimum of 0.
5. **Check a small gap:** `DocManager.drop()` waits for the last save before it removes the board. A client or API call that arrives in that moment could join a board that is about to be destroyed, and its edits would not be saved. Prove it cannot happen, or fix it.

## Done when
- Tests cover 200 dropped connections, lost database connections, extra fields, a negative connector, and joining a board while it is being dropped.
- The same process still answers after each of them.
