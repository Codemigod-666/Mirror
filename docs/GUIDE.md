# Owner's guide

Plain English notes on what exists, how it works and why. Updated with every feature.

## N1: accounts, workspaces, roles, share links, test hook

### What was built
- People sign up and log in, and get a token that proves who they are.
- A person can create workspaces and boards, and see the boards of a workspace.
- Every person has a role (owner, editor, commenter or viewer). The server checks it on every request.
- A board owner can make a share link. Anyone logged in who opens it gets that role on the board.
- A workspace owner can invite existing users by email, change their role and remove them.
- `POST /api/eval/session` makes a ready-made board with four users for the automatic graders. It only works when `EVAL_MODE=1`.

### How it works
- **Token (JWT):** login returns a signed token. The server does not store sessions. It only checks the signature and the expiry (7 days). The token holds only the user id, never the role.
- **Roles come from the database, every time.** The token says who you are. The role is looked up per request in `rbac.ts` (`getBoardRole`): the board role if there is one, otherwise the workspace role. That is why a role change or a removal works on the very next request, even for a board that is already open (M1.6).
- **Order of the checks:** no token gives 401. Not a member gives 404 (so the server does not reveal that a board exists). A member with too low a role gives 403.
- **Share links:** `share_links` holds a random token, the role it grants and an optional expiry. Joining compares the link role with the person's current role and only ever raises it.
- **Last owner rule:** a workspace must always keep one owner. Changes to members run in one database transaction that locks the workspace row, so two owners cannot demote each other at the same instant.
- **Removing a member** also deletes their explicit board roles inside that workspace. Otherwise a share link they used earlier would keep their access alive.

### Why it was done this way
- Checking the role in the database costs one small query but means there is no "stale role" problem.
- SQL always uses `$1, $2` placeholders, so user input can never become SQL.
- The eval route is registered always but answers 404 when the flag is off, so turning the flag on needs only an environment variable, not a code change.

### Files to read
- `apps/api/src/auth.ts`: register, login, token check.
- `apps/api/src/rbac.ts`: role order and `requireRole`.
- `apps/api/src/routes/boards.ts`: read, rename, share links.
- `apps/api/src/routes/members.ts`: members and boards of a workspace.
- `apps/api/src/routes/eval.ts`: the test hook.
- `apps/api/src/api.test.ts`: every role, allowed and refused.
- `docs/specs/n1-finish.md`: the behaviour this follows.

### Likely interview questions
1. *How are permissions enforced?* On the server, from the database, on every request. The token only says who you are. Hiding buttons would not be enough.
2. *Why 404 for a stranger and 403 for a low role?* 404 hides that the board exists. 403 tells a real member that this action needs a higher role.
3. *What stops a workspace having no owner?* The last-owner check, inside a transaction with the workspace row locked.

## Fix 12: two share links opened at once

- **Bug:** the join route read the role, then wrote it later. Two requests at the same moment could both read "no role", and the slower viewer write replaced the editor role.
- **Fix:** the database write itself keeps the higher role (a CASE inside the upsert), and the route returns the role that was really saved.
- **Why:** checking in code and then writing is a race. A single atomic statement cannot be interleaved.
- **File:** apps/api/src/routes/boards.ts, test: "opening an editor link and a viewer link at the same time".
- **Interview question:** *How do you stop a read-then-write race?* Put the rule inside one atomic statement (or lock the row), not in application code between two statements.
