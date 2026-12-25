---
id: 07
title: History, offline and performance
type: feature
status: done
depends_on: [06, 19]
target: 25 Dec, night
spec: M3.4, M3.5, M4, G2
---

# 07 History, offline and performance

The server part is task 19. This task adds the screens, offline work and speed.

- Compact stored updates into snapshots (task 19). Opening a board uses the latest snapshot plus newer updates.
- Version list and restore. A restore appears live for everyone and keeps the older history.
- Reconnect by itself. Offline edits are kept in the browser and merge on reconnect.
- A script that creates a 2,000-object board and measures loading and panning.

## Done when
- Tests cover compaction, restore with a second user connected, and offline edits from two users that merge.
- The 2,000-object board: measured and improved in task 26 (see `docs/specs/26-canvas-speed.md`, and `docs/spikes/canvas.md`).
