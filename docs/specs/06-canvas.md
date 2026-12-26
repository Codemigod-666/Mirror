# Spec: canvas with live editing, part 1 (task 06)

Part 1 of task 06 (see the 24 Dec 10:55 note in `docs/tasks/README.md`). Part 2 adds attached-connector checks, undo/redo tests, cursors with names, `#token=` opening and the 6-browser test, and sets the task to `done`.

## Behaviour
- `/b/<boardId>` shows the board title, the user's role, a connection status (`Connecting…`, `Live`, `Offline, reconnecting…`, `No access`) and the tldraw canvas below.
- Pan (wheel, space + drag, hand tool) and zoom (Ctrl + wheel, toolbar). Tools: select, hand, sticky, rectangle, ellipse, text, arrow (connector), frame, eraser. Draw, highlighter and line are removed, because the board document cannot hold them. A shape of another type (for example a pasted image) is removed again.
- Select one or many, move, resize, edit text and delete with tldraw's own tools. Each change is written to the shared Yjs document and appears on every other open tab.
- Owner and editor can edit. Viewer and commenter get a read-only canvas, still see every live edit, and see "View only" or "View and comment only". The server drops their changes anyway.
- The page asks for the role again every 10 s, so a role change switches between editing and read-only without a reload. A removed user sees "You no longer have access to this board."

## Live connection
- `canvas/board.ts` creates the `y-websocket` provider with `connect: false`. Before every connect and reconnect it gets a new ticket (`POST /sync/<boardId>/ticket` with the login token, `canvas/connect.ts`), sets `provider.params = { ticket }` and connects. This follows `apps/sync/src/test-tickets.ts` and `docs/specs/17-sync-ticket.md`.
- After a dropped connection the board waits 100 ms, 200 ms, 400 ms and so on, up to 5 s, then tries again. Edits made while offline stay in the local document and are sent after the reconnect.
- A 44xx close code from the server (for example 4403, access removed), or a ticket answer of 401, 403 or 404, stops the retries and shows `No access`.
- The canvas starts loading at the same time as the board request, and so does the live connection. tldraw is loaded lazily, only on the board page.

## Bad data in the document
Live edits from other browsers are not checked by the server. Every object read from Yjs goes through `cleanObject` (`canvas/doc.ts`):
- Skipped: an entry that is not a `Y.Map`, a missing or unknown `type`, or an `x` or `y` that is not a finite number.
- Fixed: `w` or `h` missing or not a number → 100. Values are clamped to the same limits as the test hooks (position ±10,000,000, size ±1,000,000). A negative or zero size is made positive (at least 1), except for a connector. Text that is not a string becomes `''` (or the number as text) and is cut to 5,000 characters. An unknown colour is ignored. A `fromId`, `toId` or `parentId` that is not a short string is ignored.
- A connector end that points to nothing, to itself or to another connector is left unattached.
- A connector is stored from its start point (`x`, `y`) to its end point (`x + w`, `y + h`), so `w` and `h` are negative for an arrow drawn left or up.
- Frames do not hold shapes on the canvas. Every shape stays a direct child of the page, so all clients show the positions in the document. Dragging or nudging a frame moves every shape whose centre lies on it by the same distance (`canvas/frames.ts`), in the same undo step. The canvas never changes `parentId`.
- The board has one page. The page menu is hidden and tldraw runs with `maxPages: 1`, so new and duplicated pages are not made. A page that appears anyway is removed, and shapes moved to it come back to the first page. The canvas takes keyboard focus when it opens, unless the user is typing in a field.
- Remote changes also apply to shapes this user locked.
- If tldraw still refuses a record, only that shape is skipped (the batch is retried one shape at a time). An object that becomes valid later appears, and one that becomes invalid disappears.

## Not in this part
Attached-connector checks, undo/redo tests and buttons beyond tldraw's own, cursors with names, `/b/<id>#token=`, the 6-browser test, AI undo (the receipt code stays in the `spike/02-canvas` branch for task 09).

## Tests (`apps/web/tests/canvas.spec.ts`)
- All six types created through the hooks appear on two tabs with the right tldraw shape; the same six created in tldraw appear through `GET /objects` with the right type, text and size.
- A real mouse drag, a resize handle drag, a hook `PATCH` and select + Delete reach the hooks and the other tab.
- Wheel, Ctrl + wheel and space + drag move and zoom the camera.
- Viewer and commenter: drag, Delete, double-click + typing and the rectangle tool change nothing. A forged write into the local document is not saved. Live edits still arrive.
- Fifteen broken objects written straight into Yjs by an editor's modified client: the broken ones are skipped, the fixable ones are drawn with fixed values, no page error, and a later valid edit and a reload still work.
- A dropped socket while tickets cannot be fetched shows `Offline, reconnecting…`; an edit made then is saved after the reconnect, and the socket address holds a ticket, never the login token.
- Editor → viewer → editor while the board is open switches read-only on and off; removing the member shows "no access".

## Part 2 (27 Dec)
- **Cursors with names** (`canvas/presence.ts`): each browser shares its mouse position (at most every 60 ms) and its selection through the Yjs awareness, which is never saved. tldraw draws them. Everything received is checked, because any member can send it. Names come from the sender's browser, so they are a help on screen, not proof of who someone is.
- **Connectors** stay attached when another person moves the shape.
- **`/b/<id>#token=<token>`** (`test-token.ts`, decision 12): accepts only the accounts of `POST /api/eval/session`, which exist only when the test hooks are on. The token leaves the address at once and is kept for that tab, so two tabs can be two people and a normal login is never replaced.
- Tests: `apps/web/tests/together.spec.ts`, with six browsers that draw 36 shapes at once and lose none.

## The look of shapes (27 Dec)
- Shared, saved and restored next to the colour: line style, fill, size, font, alignment, opacity, arrow heads, bend and route, and the place in the pile (`z`, tldraw's fractional index). `canvas/styles.ts` holds the names, allowed values and defaults.
- A field that holds its default is not stored, so older boards and untouched shapes stay as they are. The object API accepts the same fields.
- The light shape has the same style settings as tldraw's own, so the style panel offers them on shapes that someone else drew. Settings without effect are left out (a dashed line for a sticky note).
- A new frame goes behind the shapes it is drawn around.
- Shapes cannot be turned: the document stores no angle, so the handle and the shortcuts are off.
- Test: `apps/web/tests/styles.spec.ts`.

## Everyday use (27 Dec, `apps/web/tests/everyday.spec.ts`)
- **Size follows the text.** Light shapes are measured once when this user changes the text, size, font or width (`speed/grow.ts`), and the new size is stored. Text from the AI or the API that is too long for its box is shown past the edge, not cut.
- **Text enlarged by its corner** stores `scale` (0.01 to 100, default 1).
- **One person types in a shape at a time.** The awareness state holds `editing`. Others see "<name> is typing…" and cannot open the text until that person is done or gone. Two people who start within the same instant can still both get in; then the last write wins. Arrow labels and frame names are not covered.
- **One undo step is one gesture**: press to release, one key, or typing without a pause of 0.7 s.
- **A board whose objects are all out of view** opens on them.
- **Left out, because the document cannot hold them:** groups, locks, pictures, embeds and rich text (Ctrl+B, I, U, E). A pasted address becomes text; a dropped file gives a message.

## First load (27 Dec)
- The first page must not contain tldraw. `canvas/defaults.ts` holds what the live connection needs, and the build fails when tldraw gets into the main file (`keepTldrawLazy` in `vite.config.ts`).
- A board link starts loading the canvas code at once, next to the login check.
- What is on screen is painted before the other objects are copied in.
- tldraw's hatch patterns are drawn 1.5 s after opening.
- The web files are compressed during the build (`deploy/compress.mjs`), with Brotli and gzip.
- Light shapes are drawn when they first come into view (`DrawWhenSeen`); before that they hold only their text.
