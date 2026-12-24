---
id: 22
title: "Bonus: two sync servers linked by Redis"
type: feature
status: ready
depends_on: [15, 17, 18, 19]
target: 26 Dec, midday
spec: M3, bonus
---

# 22 Bonus: two sync servers linked by Redis

People on the same board can be connected to different sync servers and still see each other's edits and cursors live. Redis pub/sub carries the messages. **Redis is used for nothing else, and never holds the only copy of anything.**

## Rules
- Switched on by `REDIS_URL`. Without it, the sync server works exactly as it does today with one server.
- Every edit is saved to Postgres once, by the server that received it. The other server applies it without saving it again.
- Redis can lose messages. Each server must be able to notice and catch up from Postgres.
- **No old answers:** after a `POST` or `PATCH` on one server succeeds, a `GET` on the other must already include it.
- If Redis stops, editing and saving continue, both servers still end up with the same board, and live linking returns by itself.
- Compaction, restore, AI results, new comments, tickets and role changes must all work across both servers. Two servers must never compact the same board at once.
- Show which server a client is on somewhere simple, such as `/sync/health`, so it can be demonstrated live.

## Done when
- Tests with two servers cover: 12 clients split across both plus 300 API calls sent to either one with nothing lost, a write on one followed at once by a read on the other, a ticket made on one and used on the other, one server being killed, and Redis being stopped and started during edits.
- All existing sync tests pass both with and without `REDIS_URL`.
