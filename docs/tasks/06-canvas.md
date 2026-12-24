---
id: 06
title: Canvas with live editing
type: feature
status: ready
depends_on: [02, 04, 05, 15, 17]
target: 25 Dec, evening
spec: M2, M3
---

# 06 Canvas with live editing

Connect the library chosen in task 02 to the sync server: pan, zoom, all six object types, select one or many, move, resize, edit text, delete, attached connectors, undo and redo for your own changes, live cursors with names, read-only mode for viewers and commenters, and a visible connection status.

Also open a board from `/b/<board_id>#token=<token>` when the test hooks are on (decision 12). Remove the token from the address after reading it.

## Done when
- A browser test opens 6 browsers that edit at once, and no edit is lost.
- Objects created through the test hooks appear live, and canvas edits appear in the hooks.
- Undo never removes another person's work.
