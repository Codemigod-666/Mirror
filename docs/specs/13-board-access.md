# Spec: manage who has access to a board (task 13)

## Goal
People who join by link are not workspace members. The board owner must see them, change or remove their role, and switch links off (M1.4, M1.5). Comments need the list for mentions (M5.2).

## API
All need login (401). A non-member gets 404, a member with too low a role 403. Bad ids give 400.

| Method and path | Who | Result |
|---|---|---|
| `GET /api/boards/:id/members` | any role | `{members: [{userId, name, role, boardRole, workspaceRole, guest, email?}]}`. `role` is the effective one (board role wins). `email` only for owners. Sorted by role, then name. |
| `PATCH /api/boards/:id/members/:userId` `{role}` | owner | Sets the person's board role (any of the four). 404 if the person has no access to the board. |
| `DELETE /api/boards/:id/members/:userId` | owner | Removes the board role. A guest loses access (204). A workspace member falls back to their workspace role (200 with the new role). 409 if there is no board role to remove. |
| `GET /api/boards/:id/share` | owner | `{links: [{id, token, role, createdAt, expiresAt, expired, createdBy}]}` |
| `DELETE /api/boards/:id/share/:linkId` | owner | 204; 404 if the link is not on this board. |

`POST /api/boards/:id/share` now also returns the link `id`.

## Data
Migration `003_share_link_ids.sql` adds `share_links.id` (uuid, unique), so deleting a link does not put its secret token in a URL or a log.

## Rules and edge cases
- A board always keeps at least one person whose effective role is owner. Role changes run in one transaction that locks the board row, so two owners demoting each other at the same moment cannot both win; the second is refused because it is no longer an owner.
- Workspace owners are board owners unless they have a lower board role.
- A removed guest gets 404 on the next request; open live connections are closed by the sync server's role re-check.
- Deleting a link stops new joins at once. People who already joined keep their access until removed.
- A removed guest can join again with a link that still exists, so the owner should delete the link too.

## Screens
The share dialog (owners only) also shows "People with access" (role select, Remove for guests, "Use workspace role" for members with a board role) and "Links to this board" (role, creator, expiry, Copy, Delete).

## Tests
- `apps/api/src/api.test.ts` "board access": list for every role and refused for strangers; only the owner changes, removes, lists and deletes; a removed guest and a deleted link fail on the very next request; last-owner rule including two owners at once; a link of another board cannot be deleted.
- `apps/web/tests/share.spec.ts`: the owner deletes a link (a new person is refused) and removes a guest (the guest's next load is refused and the old link no longer works).
