---
id: 19
title: History and snapshots, server part
type: feature
status: ready
depends_on: [15]
target: 24 Dec, night
spec: M4
---

# 19 History and snapshots, server part

Server and tests only. The screens come in task 07. See decisions 3 and 8.

- Compact stored updates into snapshots. Loading a board uses the latest snapshot plus newer updates. Compaction must be safe while people are editing.
- List versions with time and author where known, view one, and restore one. Owners and editors only.
- A restore changes the live document, so everyone connected sees it, and the older history stays.

## Done when
- Tests cover compaction during live edits, a crash in the middle of compaction, and a restore with two clients connected.
- Loading a 2,000-object board from storage is measured, with the time written in the pull request.
