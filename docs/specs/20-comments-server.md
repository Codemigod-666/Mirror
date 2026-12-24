# Spec: comments and notifications, server part (task 20)

## Goal
Comments on board objects, simple replies, @mentions and in-app notifications (M5.1 to M5.4), with new comments pushed live to open boards. Screens come in task 08. Comments live in Postgres, not in the board data (decision 9).

## API
All need login (401). On board routes a non-member gets 404, a member with too low a role 403, bad ids or input 400.

| Method and path | Who | Result |
|---|---|---|
| `GET /api/boards/:id/comments[?objectId=]` | any role | `{comments: [Comment]}`, oldest first |
| `POST /api/boards/:id/comments` `{objectId?, parentId?, body, mentions?}` | commenter and above | 201 `{comment}` |
| `DELETE /api/boards/:id/comments/:commentId` | the author (still commenter or above), or a board owner | 204; 404 if not on this board or already deleted |
| `GET /api/notifications[?unread=true&limit=50]` | the logged-in person | `{notifications: [...], unread}` newest first, limit 1 to 100 |
| `GET /api/notifications/unread-count` | the logged-in person | `{unread}` |
| `POST /api/notifications/:id/read` | the person it belongs to | 204 (also when already read); 404 for anyone else |
| `POST /api/notifications/read-all` | the logged-in person | `{updated}` |

`Comment` = `{id, boardId, objectId, parentId, author: {id, name}, body, deleted, createdAt, mentions: [{userId, name}]}`.
A notification = `{id, read, createdAt, boardId, boardTitle, commentId, objectId, parentId, author, excerpt}`: everything the app needs to open the board at the comment.

Input: `body` 1 to 5000 characters after trimming; `objectId` 1 to 64 characters; neither may contain a NUL character; `mentions` up to 20 user ids. Either `objectId` or `parentId` is required.

## Data
Migration `006_comments.sql`:
- `comments`: board, object id (text, no foreign key, so comments stay readable when the object is deleted), optional `parent_id`, author, body, `deleted_at`.
- `notifications`: one row per mention (unique per comment and person), with `read_at`. The row is both the mention record and the notification.

## Rules and edge cases
- **Replies** are one level deep. A reply to a reply is attached to the first comment of the thread. A reply always takes the thread's object; a different `objectId` is 400. Replying to a deleted or unknown comment, or a comment of another board, is 404.
- **Mentions** are a list of user ids sent by the app (picked from `GET /api/boards/:id/members`), not parsed from the text. Only people who can open the board at that moment get a notification. Unknown people, people without access, duplicates and the author themself are dropped without an error, and the comment is still saved. The returned `mentions` shows who was really notified.
- **Losing access:** notifications are only listed, counted and markable while their owner can still open the board (checked in the same query). If access comes back, they appear again.
- **Delete** keeps the row with an empty body and `deleted: true`, and removes its notifications. The list hides a deleted comment unless it still has replies, so other people's answers are never lost. Owners can delete any comment (moderation); this is an assumption beyond the task text.
- Writes run in a transaction. A reply locks its thread's first comment, so a reply and a delete of that comment at the same moment cannot leave a reply under a comment that was deleted first.

## Live delivery
- The API sends `NOTIFY mirro_comments` with `{type: 'comment.created' | 'comment.deleted', boardId, commentId}` inside the saving transaction, so nothing is announced for a rolled-back write. Only ids are sent, because NOTIFY payloads are limited to 8000 bytes.
- Every sync server LISTENs on its own connection (this also works with two sync servers, task 22). For a board with open connections it reads the comment, checks in one query which of those people can still open the board, and sends only to them.
- On the board WebSocket this is message type `100` (Yjs uses 0 and 1), followed by one var-string of JSON: `{type: 'comment.created', comment}` or `{type: 'comment.deleted', boardId, commentId}`. In the browser: `provider.messageHandlers[100] = (_enc, dec) => handle(JSON.parse(decoding.readVarString(dec)))`.
- If the listener loses its database connection it reconnects (0.5 s, doubling to 10 s). TCP keepalive and a `select 1` every 15 s (5 s timeout) also catch a connection that dies without being closed. The connection's `application_name` is `mirro-comment-listener`. Comments saved while it was down are not replayed live; the app should reload the list after a reconnect.

## Not done here
- The object id is not checked against the board data (the API server does not load Yjs documents).
- No live push of notifications themselves; the app reads the unread count, and the mentioned person sees the new comment live if the board is open.

## Tests
- `apps/api/src/api.test.ts` "comments and notifications": every role reading and writing, strangers; bad input; replies and threads; delete rules including owners and a demoted commenter; mentions, read, unread count, read-all, only the owner marks; a mention of someone without access; a person who loses access after being mentioned (and gets it back); one NOTIFY per save and delete, none for a refused write.
- `apps/sync/src/sync.test.ts` "live comments": delivery to every open connection of the board and not to other boards, with author and mentions; delete events; a person removed a moment ago gets nothing even before the role re-check closes them; bad events ignored; the listener reconnects after its connection is killed.
