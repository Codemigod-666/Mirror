# Spec: comment screens (task 08)

The server part, with the API and the live message format, is `docs/specs/20-comments.md`.

## Behaviour
- **Comments button** on the board bar with the number of comments. It opens a panel beside the canvas (over it on a phone).
- **The panel follows the selection.** One object selected: only its comments, and a box to write one. Nothing selected: every thread on the board, newest first, each with a link to its object.
- **Replies** are one level deep. Enter sends, Shift+Enter makes a new line. Unsent text is kept per object while the page is open.
- **Mentions:** typing `@` lists the people on the board. The names found in the text decide who is mentioned; when two people share a name, only the one picked from the list is.
- **Pins:** objects with comments show a count on their top right corner; a click opens the panel there.
- **Roles:** owners, editors and commenters can write. Viewers only read. A person can delete their own comments, an owner any.
- **A deleted object** keeps its comments in the full list, marked "On a deleted object".
- **Notification bell** on every page. The count is read every 10 s, and at once when a live comment on the open board mentions the user. Opening one marks it read and goes to `/b/<board>?comment=<id>`: the object is selected and moved into view, and the comment is highlighted.

## Edge cases
- Comments that arrive while the list is loading are applied on top of it. After a reconnect the list is loaded again, because live messages are not repeated.
- A notification for a comment that is gone shows "That comment was deleted."
- Canvas shortcuts do nothing while typing in the box.

## Code
`apps/web/src/comments/` (`model.ts` holds the pure rules), `canvas/handle.ts` (what the page may ask of the canvas), `canvas/CommentPins.tsx`.

## Tests
`apps/web/tests/comments.spec.ts`: mention, live bell, open, highlight and reply; drafts; deleted object; a notification opened from another page to an object far away; viewer; live delete; the pure rules.
