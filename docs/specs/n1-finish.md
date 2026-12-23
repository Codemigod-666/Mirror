# Spec: finish N1 (share links, members, board list, eval session)

Branch `feat/n1-finish`. Covers M1.4, M1.5, M1.6, M1.3 (list) and the `POST /api/eval/session` test hook.

## Behaviour
**Share links** (`routes/boards.ts`)
- `POST /api/boards/:id/share` body `{role: editor|commenter|viewer, expiresInHours?: 1..8760}`. Owner only. Returns `201 {token, role, expiresAt}`. The token is 32 random bytes in url-safe base64.
- `POST /api/share/:token/join`. Any logged-in user. Unknown or expired token: 404. Returns `{boardId, role, changed}`.
- Joining never lowers a role: the person's current effective role is the board role, else the workspace role. If it is already at or above the link role, nothing changes (`changed: false`). Otherwise their `board_members` row is set to the link role. A link can never give `owner` (the table check and the zod enum both refuse it).

**Workspace members** (`routes/members.ts`)
- `GET /api/workspaces/:id/members`: any member. Returns `{members: [{userId, email, name, role}]}`.
- `POST /api/workspaces/:id/members` `{email, role}`: owner only. The user must already exist (404 `user not found`). Already a member: 409.
- `PATCH /api/workspaces/:id/members/:userId` `{role}`: owner only. 404 if not a member.
- `DELETE /api/workspaces/:id/members/:userId`: owner only. Also removes that person's explicit board roles in this workspace so the removal really takes access away. 204.
- The last owner can never be demoted or removed (409). Checked inside a transaction holding a lock on the workspace row.
- Roles are read from the database on every request, so changes apply at once (M1.6).

**Boards in a workspace** `GET /api/workspaces/:id/boards`: any workspace member. Returns `{boards: [{id, title, role}]}` where `role` is the caller's effective role on each board. Non-members get 404.

**Eval hook** `POST /api/eval/session`: 404 unless `EVAL_MODE=1`. Creates in one transaction four users, one workspace (owned by the owner user) and one board with the four roles. Returns `{board_id, owner_token, editor_token, commenter_token, viewer_token}`. Tokens are the same JWTs login produces.

## Edge cases
- Bad uuid or body: 400. Missing or bad token: 401. Not a member: 404. Member with too low a role: 403.
- Two users joining the same link at once is safe (upsert).
- Email lookups are lower-cased.

## Tests (`src/api.test.ts`, run with `npm test`, real database)
Auth (register, duplicate, login, wrong password, `/api/me`, no token); board role matrix (viewer, commenter, editor, owner x read and rename); share links (create allowed for owner only, join raises role, join never lowers, expired and unknown 404); members (owner only, last-owner guard, remove revokes board access, role change applies at once); board list; eval hook on and off.
