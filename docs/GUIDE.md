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

## Task 05: app screens

### What was built
- A React web app in `apps/web`: sign up, log in, log out, workspaces, boards, members, share dialog, joining by link and an empty board page.

### How it works
- **Login state:** the token from the server is kept in the browser (`localStorage`) and sent as `Authorization: Bearer` on every call (`src/api.ts`). On start the app asks `/api/me` to check it is still valid. A 401 on a protected call logs the person out.
- **Protected pages:** `RequireAuth` sends logged-out visitors to `/login?next=<where they were>`. After login they return there. That is how a share link works for a logged-out person: link, login or sign up, board. Only paths inside the site are accepted as `next`, so the login page cannot be used to send people to another site.
- **Roles in the screen:** the server tells each list the person's role. Buttons the role cannot use are hidden. This is comfort only; the server rejects the call anyway.
- **Same address for the browser:** the dev server proxies `/api` to the API and `/sync` plus the object routes to the sync service, like the production proxy will.
- **States:** every list shows loading, empty and error (with Retry) so the screen is never blank.

### Why
- Hiding buttons is not security; the real check is on the server. The screens only avoid showing things that would fail.
- A redirect with `next` keeps the share-link flow to one idea instead of special cases.

### Files to read
- `apps/web/src/api.ts`, `auth.tsx`: calls and login state.
- `apps/web/src/pages/WorkspacesPage.tsx`: workspaces, boards, members.
- `apps/web/src/pages/JoinPage.tsx`, `ShareDialog.tsx`: sharing.
- `apps/web/tests/share.spec.ts`: browser tests with two users.

### Likely interview questions
1. *Where do you keep the login token and what is the risk?* In `localStorage`; a script injected into the page (XSS) could read it. React escapes text by default and we never insert raw HTML. A cookie with HttpOnly is the stricter alternative.
2. *Why hide buttons if the server checks anyway?* So people do not see actions that will fail. The server check is the one that protects the data.
3. *How does opening a share link work when logged out?* The page redirects to login with the link as `next`, and after login it joins the board.
