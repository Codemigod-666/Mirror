---
id: 24
title: One browser test for every scoring row
type: feature
status: ready
depends_on: [07, 08, 09, 18]
target: 27 Dec, morning
spec: M1 to M6, T1 to T4
---

# 24 One browser test for every scoring row

Browser tests that act like the graders, and can run against any address, including the live site. Write each part as soon as its feature is merged; do not wait for all of them.

| Row | Test |
|---|---|
| Permissions, 10 | Every role, allowed and refused, through the hooks and the browser |
| Canvas, 15 | Create, edit, move, resize, delete, undo and redo for all six types |
| Live sync, 20 | `POST /api/eval/session`, many API calls at once from all allowed users, then 6 browsers editing together. All end with the same objects |
| Offline and history, 12 | Two browsers edit offline and merge. A restore reaches everyone |
| Speed, 8 | 2,000 objects: time from opening the address to a usable board, with an empty cache, and frames per second while panning |
| Comments, 5 | Thread, mention, notification opens the comment |
| AI, 20 | All three features, progress shown, undone by a second editor |

## Done when
- One command runs everything and prints a line per row.
