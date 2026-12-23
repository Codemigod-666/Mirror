---
id: 01
title: Finish accounts, workspaces and permissions
type: feature
status: ready
depends_on: []
target: 24 Dec, midday
spec: M1, section 4
---

# 01 Finish accounts, workspaces and permissions

Auth, workspaces, board creation, board read and rename, and role checks already exist. Build:
- Share links: the owner creates one for editor, commenter or viewer, and a logged-in user joins. Joining never lowers an existing role, including one that comes from the workspace. `boards.ts` already has the imports.
- Workspace members: list, invite an existing user by email, change role, remove. A workspace must always keep an owner.
- List the boards in a workspace.
- `POST /api/eval/session`, only when `EVAL_MODE=1`, otherwise 404. Many calls at once must work.

## Done when
- `npm test` covers auth and every role, both allowed and refused.
- The eval call returns the five exact fields, and each token has the right role on the board.
