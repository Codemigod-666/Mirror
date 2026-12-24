# Spec: history and snapshots, server part (task 19)

Covers M4.1 to M4.5 on the server. The screens come in task 07. Decisions 3 (snapshots in Postgres) and 8 (a restore is a new edit; history is never deleted).

## Data (migration `004_board_history.sql`)
- `board_updates.user_id`: who made the update, when the sync server knows (a live connection or a restore). Updates from the object test hooks have no author.
- `board_snapshots`: `id`, `board_id`, `data` (whole Yjs state), `object_count`, `authors uuid[]` (users whose updates went into it since the snapshot before), `restored_from` (the version a restore went back to), `edited_at` (newest edit inside it), `created_at`.

Every snapshot holds the whole board, so each one is a version, and any one can be opened without the others.

## Loading
Newest snapshot plus every update still in `board_updates`, read in one repeatable-read transaction, so a compaction that commits between the two reads cannot hide anything. Applying an update twice is harmless in Yjs.

## Compaction
One transaction: take a per-board advisory lock (one compaction at a time, also across several sync servers), read the newest snapshot and the stored updates, merge them, insert the new snapshot, delete **exactly the update ids that were read**, commit.
- Safe during live edits: it only reads stored rows and never touches the open document. An update written meanwhile is not read, so it is not deleted and is loaded on top of the new snapshot.
- Safe in a crash: nothing is visible until the commit. A crash leaves the old snapshot and all updates.
- When: after `SYNC_COMPACT_EVERY` stored updates (default 500), at the first stored update after `SYNC_COMPACT_INTERVAL_MS` (default 10 minutes), when a board goes idle and is closed, on "save a version", and around a restore. A failed background compaction is logged; the updates stay and the next one tries again.

## API (sync server, owners and editors only)
| Call | Result |
|---|---|
| `GET /api/boards/:id/versions?limit=50&before=<id>` | `{ versions: [{ id, createdAt, objectCount, restoredFrom, authors: [{ id, name }] }] }`, newest first, `limit` 1 to 200 |
| `POST /api/boards/:id/versions` | save the current state now: `{ version: id }`, or `{ version: null }` when nothing changed |
| `GET /api/boards/:id/versions/:vid` | `{ id, createdAt, restoredFrom, objects }` (same object format as the test hooks) |
| `POST /api/boards/:id/versions/:vid/restore` | `{ restoredFrom, version, savedBefore }` |

Errors as in the object hooks: 401 no token, 404 not a member, 403 viewer or commenter, 400 bad id or query, 404 version of another board or unknown. Version ids are strings.

## Restore
1. Save what is stored, then compact, so the state just before the restore is a version (`savedBefore`) and the restore can be reversed.
2. Change the live `objects` map until it equals the version: delete objects that are not in it, and set only fields that differ. It is one normal edit with the user as author, so it reaches every connected client and is stored like any edit. Nobody is disconnected.
3. Save and compact again, marked `restored_from`.

Only the `objects` map is restored. Other board data (for example the AI run log of task 21) keeps going forward.

## Tests (`apps/sync/src/history.test.ts`)
- Two browsers and the API edit while compaction runs automatically every 15 updates and a second compactor loops beside it; storage equals the live board, also after a restart.
- A crash before commit (the database connection is killed, and a thrown error): no snapshot added, no update lost, the next compaction works.
- A restore with two clients connected: both show the version, the history keeps all three versions with authors, and restoring `savedBefore` undoes it.
- Roles, bad ids, versions of other boards, paging.
- Loading 2,000 objects from 2,000 raw updates and from a snapshot, and a browser receiving them; the times are printed.
