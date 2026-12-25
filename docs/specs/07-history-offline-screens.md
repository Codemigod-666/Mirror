# Spec: version history on screen and offline work (task 07)

The server part is `docs/specs/19-*.md` (versions, compaction, restore).

## Version history
- **History button** for owners and editors; viewers and commenters do not see it (the server refuses them too).
- The panel lists versions, newest first: time, who worked on it, number of objects, and whether it came after a restore. 30 at a time.
- **Save version** saves the board as it is now. Versions are also made by the server while people work.
- **Looking at a version** draws it as plain SVG over the canvas. It never touches the live board. Escape or "Back to the board" closes it.
- **Restore** asks once, then is one normal live edit: everyone sees it at once and nobody is disconnected. The board just before the restore is saved as a version, so a restore can be taken back.

## Offline work
- The canvas stays usable without a connection. A message says that changes are kept in this browser.
- `canvas/pending.ts` keeps this user's own edits that the server may not have: everything made while offline, and the last 45 s while online (a dead connection is noticed after at most 30 s). They are written to `localStorage` per user, board and tab: 0.3 s after an offline edit, and when the page closes.
- On the next visit they are applied after the first sync, only when the user may still edit. Applying an edit twice changes nothing in Yjs, so keeping one too long is safe.
- Two people who edit offline both keep their work. Different fields of one object merge; for the same field one of the two values wins, the same one for everybody.
- When the user lost the right to edit meanwhile, the edits are given up with a message and the board is loaded again from the server, so the screen never shows something that was not saved.

## Limits
- Opening the page itself needs a connection. Only a board that is already open keeps working offline.
- If browser storage is full or blocked, offline edits live only as long as the tab.

## Tests
`apps/web/tests/history.spec.ts`: save, preview, restore with a second person connected, and restoring forward again; two people offline with one closing the tab; offline edits after losing the right to edit. Compaction is tested in `apps/sync/src/history.test.ts`.
