---
id: 12
title: Opening two share links at once can lower a role
type: bug
status: ready
depends_on: [01]
target: 24 Dec, midday
spec: M1.5
---

# 12 Opening two share links at once can lower a role

**Found while testing pull request 1.** A user who joins with an editor link and a viewer link at the same moment sometimes ends up as a viewer (14 of 40 tries).

**Cause:** the join route reads the current role first and writes later. The `on conflict ... do update` then overwrites a higher role that was saved in between.

**Expected:** joining never lowers a role, even when requests overlap. Make the database write itself refuse to lower the role, and return the role that was really saved.

## Done when
- A test joins with both links at the same time for at least 40 new users, and every one of them ends as editor.
