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
## Task 04: sync server and object test hooks

### What was built
- A new service, `apps/sync`. Every board has one shared Yjs document there. Browsers connect over a WebSocket, and the test-hook calls `GET/POST/PATCH /api/boards/{id}/objects` change the same document.
- Every change is saved to the database (table `board_updates`), so a restart loses nothing.

### How it works
- **CRDT (Yjs):** each change is a small update that can be applied in any order and still gives the same result. Two people changing different fields of one object both win. Two people changing the same field end with one value, the same for everybody. This is why 12 editors do not conflict.
- **Document shape:** `objects` is a map from object id to a flat map of fields. A flat map means a field-level merge and an easy bridge to any canvas.
- **Connecting:** the browser sends the token in the URL (browsers cannot set headers on a WebSocket). The server checks it, finds the role in the database, then both sides exchange what the other is missing. That same exchange is how offline edits merge when a client reconnects.
- **Roles on a live connection:** the server drops document changes from viewers and commenters, and re-checks the role every 3 seconds, so a demotion or removal works on a board that is already open.
- **REST hooks write into the same document.** The browsers get the change instantly through the normal sync. The call answers only after the change is stored.
- **Saving:** updates are appended in order. On load the server replays them. (Snapshots to make loading fast come in task 07.)

### Why
- One service owns the document, so there is exactly one copy to keep correct. Redis and pub/sub are not needed with one instance.
- Waiting for the save before answering means "confirmed" really means "will survive a crash".

### Files to read
- `apps/sync/src/docs.ts`: the document per board, saving, loading.
- `apps/sync/src/server.ts`: REST hooks, WebSocket connection, role checks.
- `apps/sync/src/objects.ts`: input rules and how objects are stored in the document.
- `apps/sync/src/sync.test.ts`: 12 clients plus API calls at once, role tests, restart test.
- `docs/specs/04-sync-server.md`.

### Likely interview questions
1. *What is a CRDT and why use one?* Data that can be changed on many devices and merged in any order with the same result, with no central lock. It makes live editing and offline merging safe.
2. *How do you stop a viewer from editing?* The server ignores their update messages. Hiding buttons in the browser is not enough, because anyone can send messages themselves.
3. *Why does the REST call wait before answering?* So an answer of success means the edit is in the database even if the server crashes a moment later.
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

## UI redesign (Impeccable)

### What was built
- A new look for every screen except the canvas: login and sign up, workspaces and boards, members, the share dialog, joining by link, the header, and every loading, empty and error state.
- `apps/web/PRODUCT.md` (who uses Mirro and what the screens must feel like) and `apps/web/DESIGN.md` (colours, type, spacing, components and rules).
- Ready-made styles for the comments panel (task 08) and the board header (canvas task), so those tasks do not invent their own look.

### How it works
- `src/theme.css` loads after `styles.css` and overrides it. Colours, sizes and shadows are CSS variables at the top; components (buttons, lists, dialog, chips, skeletons) follow.
- Base rules use `:not(:where(.canvas *))`, so nothing inside the canvas is touched, and `:where` keeps the selector weak so components can still override it.
- The share dialog is a native `<dialog>` opened with `showModal()`: the browser traps focus, closes on Escape and returns focus to the button that opened it.
- `src/ui.tsx` gives one loading skeleton (with a screen-reader label), one error box (`role="alert"` plus Retry), a role chip and an avatar.
- Labels, button names and test ids stayed the same, so the Playwright tests did not change.

### Why
- One accent colour (marker green) for actions and focus only; the colour belongs to the board content, not the chrome.
- Lists with dividers instead of nested cards: faster to scan when someone joins a meeting and needs the right board.
- `styles.css` and `BoardPage.tsx` were left untouched so the canvas branch merges without conflicts.

### Files to read
- `apps/web/DESIGN.md`, `apps/web/PRODUCT.md`.
- `apps/web/src/theme.css`, `ui.tsx`, `icons.tsx`.
- `apps/web/src/pages/WorkspacesPage.tsx`, `ShareDialog.tsx`, `AuthPage.tsx`.

### Likely interview questions
1. *How did you restyle the app without breaking the canvas?* A new stylesheet loaded last, with base rules that exclude `.canvas` descendants via `:not(:where(...))`; the canvas files were not edited.
2. *Why a native `<dialog>`?* It gives focus trapping, Escape and focus return for free and correctly, instead of hand-written code.
3. *How do you know accessibility holds?* Text colours are checked for at least 4.5:1 contrast, every control has a visible `:focus-visible` ring, there is a skip link, loading and error states are announced, and motion respects `prefers-reduced-motion`.

## Task 15: sync server hardening

### What was fixed
- **Crash on dropped connections.** A browser that disconnected while the server was still checking its role could crash the whole server, and so every board. The raw socket now has an error handler, and the server stops if the socket is already closed.
- **Database restart.** The database pool now logs a lost idle connection and reconnects on the next query instead of stopping the process.
- **Extra fields are accepted.** Test tools may send fields we do not support (`fill`) or send a whole object back in `PATCH`. Unknown fields are ignored; `id` and `type` never change.
- **Connectors can point up or left.** A connector is a line from (x, y) to (x + w, y + h), so its `w` and `h` may be negative. Other types still must not be negative.
- **Closing a board safely.** A board is now removed from memory the moment it is dropped, so nobody can join a copy that is about to be destroyed. Whoever loads it next waits for the last save to finish, then reads the board from the database. A board that someone is using (a REST call or a connecting browser) is never dropped.

### Why
- One bad connection must never be able to stop a shared server.
- Being strict about unknown fields only breaks tools that are slightly different from ours; ignoring them is safer.

### Files to read
- `apps/sync/src/server.ts` (upgrade handler), `docs.ts` (`DocManager.get` and `drop`), `objects.ts`, `config.ts`.
- `apps/sync/src/sync.test.ts`, the "hardening" tests.

### Likely interview questions
1. *Why must a Node server handle `error` on every socket?* An `error` event with no listener is thrown as an uncaught exception and ends the process.
2. *How do you avoid serving a document that is being destroyed?* Remove it from the map first, so new callers cannot find it, and make the next load wait until the old copy is saved.
3. *Why count users of a document?* So the cleanup timer can tell whether anybody is still using it before dropping it.
## Fix 14: the API survives a database restart

### What was fixed
The API's database pool had no handler for a lost idle connection. When Postgres restarted, Node treated that as an unhandled `error` event and ended the process. The pool now logs it and opens a new connection on the next query. (The sync server got the same fix in task 15.)

### Why
A short database restart should cost one failed request at most, not the whole service.

### Files to read
- `apps/api/src/db.ts`, and the "database restart" test in `apps/api/src/api.test.ts`.

### Likely interview questions
1. *Why did the process exit?* An `error` event with no listener is thrown as an uncaught exception.
2. *How does the test end only its own connections?* It collects the backend ids of its own pool and terminates exactly those from a second connection, so other programs sharing the database are not touched.
## Fix 16: find shared boards again, and stay logged in during an outage

### What was built
- A "Shared with me" list on the home page with the boards a person joined by link.
- `GET /api/boards/shared`, which returns those boards with the role and the workspace name.
- The app no longer logs people out when `/api/me` fails because the server is down. Only a 401 logs out; other errors show a Retry button.

### How it works
- **Shared boards:** a share link adds a row to `board_members` but not to `workspace_members`. The new query takes the caller's `board_members` rows and drops boards whose workspace the caller already belongs to (`not exists`), because those already show under the workspace.
- **Login check:** on start the app calls `/api/me`. A 401 means the token is bad, so it is deleted. Any other failure (network error, 502, 503) means the server could not answer; the token is kept and the page says "You are still logged in" with Retry. A reload also tries again.
- **Ports:** the Vite proxy and the Playwright config read `API_PORT`, `SYNC_PORT` and `WEB_PORT` from the root `.env`, so several copies of the project can run tests at the same time.

### Why
- Only the server can say a token is invalid, and it says so with 401. Treating "no answer" as "bad token" turned a short restart into a logout for everyone.
- Listing only boards outside the person's workspaces keeps each board in one place on the screen.

### Files to read
- `apps/api/src/routes/boards.ts`: `GET /api/boards/shared`.
- `apps/web/src/auth.tsx`: `loadMe`, the 401 rule and the Retry screen.
- `apps/web/src/pages/WorkspacesPage.tsx`: `SharedBoards`.
- `apps/web/tests/shared.spec.ts`, `apps/api/src/api.test.ts` ("shared boards"), `docs/specs/16-shared-boards.md`.

### Likely interview questions
1. *Why delete the token only on a 401?* A 401 is the server saying the token is not valid. A 503 or a network error says nothing about the token, so deleting it would log people out for a problem that fixes itself in seconds.
2. *How do you test a server outage in a browser test?* Playwright's `page.route` answers `/api/me` with 503 for that page only, then the route is removed to simulate the server coming back. No real server has to be stopped.
3. *Why is `/api/boards/shared` not confused with `/api/boards/:id`?* The router matches fixed paths before parameters, and the `:id` routes also check that the id is a UUID.
## Task 13: manage who has access to a board

### What was built
- Anyone who can open a board can see the list of people with access and their roles. Comments will use it for @mentions.
- The board owner can change anyone's role on the board, remove a guest, and give a workspace member back their workspace role.
- The board owner can see all share links of the board and delete one. A deleted link stops working at once.
- The share dialog shows both lists.

### How it works
- **Who has access:** the people with a board role (`board_members`) plus the members of the board's workspace. The board role wins, the same rule as `getBoardRole`. A "guest" is someone with no workspace role.
- **Remove** deletes the board role. For a guest that means no access, so their next request gets 404, and the sync server closes their open connection at its next role check. A workspace member falls back to their workspace role. To take away a workspace member's access completely, the workspace owner removes them from the workspace.
- **Last owner:** changes run in one transaction that locks the board row (`select ... for update`). Inside it the server counts the owners. Two owners demoting each other at the same time are handled one after the other; the second is refused because they are no longer an owner.
- **Links** got a separate `id` (migration 003). The owner deletes a link by its id, so the secret token is never part of a URL in a log. Joining looks the link up on every call, so a deleted row means "link not found" straight away.
- Only owners see email addresses in the list; everyone else sees names and roles.

### Why it was done this way
- Deleting the link row instead of marking it "revoked" keeps the join query unchanged and simple. We lose the history of old links, which the spec does not need.
- A deleted link does not throw out people who already joined. They are members now and are removed one by one, so the owner stays in control.

### Files to read
- `apps/api/src/routes/access.ts`: list, change and remove people; list and delete links.
- `apps/api/migrations/003_share_link_ids.sql`
- `apps/web/src/pages/ShareDialog.tsx`
- `apps/api/src/api.test.ts` ("board access") and `apps/web/tests/share.spec.ts`
- `docs/specs/13-board-access.md`

### Likely interview questions
1. *How does a removed guest lose access straight away?* Roles are read from the database on every request, and the sync server re-checks open connections. There is no role inside the token to go stale.
2. *How do you stop a board ending up with no owner when two owners act at once?* Both changes lock the same board row, so they run one after the other, and the count of owners is taken inside the lock.
3. *Why give links an id when the token is already unique?* The token is a secret. Using it in a delete URL would leave it in proxy and server logs.

## Task 20: comments and notifications, server part

### What was built
- Comments on board objects, one level of replies, and @mentions. Every role can read; commenters and above can write; people delete their own comments, and owners can delete any.
- Notifications for mentioned people: a list, an unread count, mark one as read, mark all as read.
- New and deleted comments reach everyone who has the board open, without a refresh.

### How it works
- **Storage:** two tables (migration 006). `comments` holds the text and the Yjs object id. `notifications` has one row per mention, which is also the mention itself.
- **Mentions** are user ids the app sends with the comment. The server keeps only people who can open the board right now, so a stale or made-up id never creates a notification.
- **Access is checked at read time too:** the notification queries join the board roles, so someone removed from a board stops seeing its notifications at once, with nothing to clean up.
- **Live:** the API runs `pg_notify('mirro_comments', ...)` inside the same transaction as the insert. Postgres sends it only after the commit. Each sync server listens, reads the comment, checks who on that board may still see it, and sends it over the board's WebSocket as message type 100.
- **Delete** empties the comment and marks it deleted instead of removing the row, so replies by other people stay.

### Why it was done this way
- Decision 9 keeps comments out of the board data: permissions, mentions and notifications are simple SQL, and history restores or AI undo can never remove a comment.
- Postgres LISTEN/NOTIFY needs no new service and already reaches every sync server, which matters for the two-server bonus.
- Sending only ids keeps the notice under the 8000-byte NOTIFY limit, and the sync server reads the current row, so a comment deleted in the meantime is never sent as new.

### Files to read
- `apps/api/src/routes/comments.ts`
- `apps/api/migrations/006_comments.sql`
- `apps/sync/src/comments.ts` and the `relay` lines in `apps/sync/src/server.ts`
- `apps/api/src/api.test.ts` ("comments and notifications") and `apps/sync/src/sync.test.ts` ("live comments")
- `docs/specs/20-comments-server.md`

### Likely interview questions
1. *How does a new comment reach other browsers?* The API saves it and sends a Postgres NOTIFY in the same transaction. Each sync server listens and pushes it on the WebSocket of that board, after checking that each person still has access.
2. *What happens when someone is mentioned and then loses access?* The notification row stays, but every notification query joins the current board roles, so they no longer see or count it. If access comes back, it shows again.
3. *Why not parse "@name" from the text?* Names are not unique. The app picks people from the member list and sends their ids, and the server checks each one.
## Task 21: AI jobs, server part

### What was built
- A new service, `apps/ai-worker`, that runs AI jobs: group sticky notes into themes (cluster), turn a sentence into a diagram, and summarise the board. For now it uses a mock AI, so no keys are needed.
- API routes to start a job and follow its progress, with a daily limit per person and for the whole site.
- In sync: one internal route that applies an AI result as a single edit, a list of AI runs per board, and "Undo AI result" for any editor.

### How it works
- **Job queue in Postgres:** the API inserts a row into `ai_jobs`. The worker takes the oldest due row with `for update skip locked`, so two workers never take the same job.
- **Lease:** a running job has `locked_until`. The worker keeps moving it forward while it works. If the worker crashes, the time runs out and another worker takes the job. Every write also checks the attempt number, so the old worker cannot change a job that was taken over. If a heartbeat finds the job taken over, the worker stops the AI call and never applies its result.
- **Never twice on the board:** the job id is also the run id. Sync remembers every run inside the board document, so if a worker applies a result and then crashes, the next worker's apply is ignored. Sync answers that repeated apply only after the first one is saved, so a job is never marked done for a result that could still be lost.
- **Checks before the board:** every AI reply is checked with zod (right shape, only selected notes, no note in two groups, edges only between real shapes). A bad reply is retried, then the job fails with a plain message, and the board is not touched.
- **Layout:** `@dagrejs/dagre` places the frames and the diagram shapes. All new objects and moves go in one Yjs transaction, so other people see the result appear at once.
- **Undo:** the run record keeps what the AI created and the old values of what it moved. Undo removes or restores only objects that still look exactly like the AI left them; anything a person edited since stays.
- **Limits:** use is counted in its own table, `ai_usage` (day, person, runs), because jobs are deleted with their board and must not give runs back. The check and the count happen in one transaction under an advisory lock, so 8 requests at the same moment still stop at the limit.

### Why
- A table in Postgres is enough for a few jobs a minute, and it needs no new server (decision 4).
- Only sync writes the board document, so the worker hands results to sync over a private route protected by a secret (decision 5). Caddy never routes `/internal`.
- Keeping the run record in the board document means undo works even after a sync restart, and it is saved with the board (decision 6).
- Undo should never destroy a person's work (decision 7).

### Files to read
- `apps/api/migrations/005_ai_jobs.sql`, `apps/api/src/routes/ai.ts`: jobs and limits.
- `apps/ai-worker/src/worker.ts`: claim, lease, steps, retries. `provider.ts`, `reply.ts`, `layout.ts`: mock AI, checks, layout.
- `apps/sync/src/ai.ts`: apply, undo, run list. `apps/sync/src/server.ts`: the routes.
- Tests: `apps/ai-worker/src/worker.test.ts`, `apps/sync/src/ai.test.ts`, `apps/sync/src/sync.test.ts` ("AI results"), `apps/api/src/api.test.ts` ("AI jobs"). Spec: `docs/specs/21-ai-server.md`.

### Likely interview questions
1. *What happens if the worker crashes in the middle of a job?* The lease stops being renewed, so after `AI_LEASE_MS` another worker takes the job and runs it again. If the first worker had already applied the result, sync sees the same run id and ignores the second apply, so the result is on the board once.
2. *How do you stop two requests from going over the daily limit together?* Both requests take the same Postgres advisory lock inside their transaction. The second one waits, then sees the first one's count, so the count is always right. The count lives in `ai_usage`, not in `ai_jobs`, so deleting a board does not give runs back.
3. *Why not just delete everything the AI made on undo?* Someone may have edited a note or a shape after the AI made it. Undo only touches objects that still match what the AI wrote, and it also keeps anything a kept object depends on, like a frame that still holds a person's note.
## Fix 17: keep the login token out of the live connection address

### What was fixed
- The browser used to open the live connection with its 7-day login token in the address (`/sync/<board>?token=...`). Addresses are often written to logs, so a log could leak a working login.
- Now the browser first calls `POST /sync/<board>/ticket` with its login token in the normal `Authorization` header and gets a **ticket**. It opens `/sync/<board>?ticket=<ticket>`. A ticket works once, only for that person and that board, and only for 30 seconds. Login tokens in the address are refused.
- A refused WebSocket handshake (for example a broken `Sec-WebSocket-Key`) used to keep the board in memory for ever. It is now released.

### How it works
- The ticket is 32 random bytes. The database stores only its SHA-256 hash in `sync_tickets` (migration 003), with the user, the board and the expiry time.
- Connecting runs one `delete ... returning` for that hash. The row disappears in the same step that reads it, so the ticket cannot be used twice, even by two connections at the same moment or on two sync servers.
- The role is still read from the database at connect time and checked every 3 seconds, exactly as before.
- The `y-websocket` client would reconnect with its old address, which now holds a used ticket. The client therefore stops the automatic reconnect, fetches a new ticket, and connects again after a short, growing delay (`withTickets` in the test file shows how).
- For the leak: after the board is loaded, the server watches the socket. If it closes before the WebSocket is accepted, the board is released.

### Why
- A short-lived, single-use ticket is worthless once it is in a log. The long-lived login token never leaves the header.
- Tickets live in Postgres instead of server memory, so the second sync server (task 22) can accept a ticket that the first one issued.
- Storing a hash means a database dump does not contain usable tickets.

### Files to read
- `apps/sync/src/server.ts`: `issueTicket`, `useTicket`, the `/sync/:id/ticket` route and the upgrade handler.
- `apps/api/migrations/003_sync_tickets.sql`, `docs/specs/17-sync-ticket.md`.
- `apps/sync/src/sync.test.ts`: the ticket tests, "a refused WebSocket handshake ..." and "a client reconnects by itself ...".

### Likely interview questions
1. *Why not just put the login token in the WebSocket address?* Browsers cannot set headers on a WebSocket, so the address is the easy place, but addresses are logged by proxies and servers. A one-time ticket that expires in 30 seconds is useless to anyone who reads the log later.
2. *How do you make sure a ticket is used only once?* Using it deletes it: `delete from sync_tickets where hash = $1 returning ...`. Postgres lets only one statement delete a row, so a second attempt finds nothing.
3. *Why does each reconnect need a new ticket?* The old one is spent the moment it is used. So the client asks for a new ticket before every connect, including after being offline or after a server restart.
## Task 19: history and snapshots, server part

### What was built
- Stored board edits are compacted into snapshots, so a board opens from one snapshot plus a few newer edits instead of thousands of small ones.
- Every snapshot is a version. Owners and editors can list versions (time, authors, number of objects), open one, save one now, and restore one.
- A restore changes the live board for everyone who is connected, and no history is deleted.

### How it works
- **Storage:** `board_updates` holds each edit as it happens (now with the author when known). `board_snapshots` holds whole-board states. Loading reads the newest snapshot and every update still stored, inside one repeatable-read transaction.
- **Compaction** (`compact` in `history.ts`) is one transaction: lock the board, read the newest snapshot and the stored updates, merge them, write the new snapshot, delete exactly the updates it read, commit. It runs every 500 stored updates, at the first edit after 10 minutes, when an idle board is closed, and around a restore.
- **Restore** first saves the current state as a version, then edits the live `objects` map until it equals the chosen version (deleting extra objects and setting only fields that differ), then saves again with `restored_from` set. Because it is a normal edit, the sync server sends it to every client like any other change.
- **Measured:** loading a 2,000-object board from storage took about 70 to 95 ms from a snapshot and 105 to 170 ms from 2,000 raw updates on the development machine. A connected test browser had all 2,000 objects 160 to 335 ms after it started connecting. The live site is measured in task 07.

### Why
- Decision 3: snapshots stay in Postgres, so there is nothing new to run or back up.
- Decision 8: a restore is a new edit, so it is live for everyone and can itself be reversed by restoring the version saved just before it.
- Compaction never touches the open document and only deletes rows it has read, so edits made during a compaction are never lost, even with two sync servers (task 22). The transaction means a crash leaves either the old rows or the new snapshot, never half of each.

### Files to read
- `apps/sync/src/history.ts`: `loadState`, `compact`, `restoreVersion` and the version routes.
- `apps/sync/src/docs.ts`: when a board compacts (`maybeCompact`, `compactNow`, `drop`).
- `apps/api/migrations/004_board_history.sql`, `docs/specs/19-history-server.md`, `apps/sync/src/history.test.ts`.

### Likely interview questions
1. *How do you compact while people are still editing?* The compactor reads only what is already stored and deletes exactly those rows by id in the same transaction. Anything written meanwhile is untouched and is loaded on top of the snapshot. Yjs updates can be applied in any order and more than once, so the result is always the same document.
2. *What happens if the server dies in the middle of a compaction?* The snapshot insert and the deletes are in one transaction, so Postgres rolls both back. The test kills the database connection just before commit and checks that no update was lost.
3. *Why is a restore not "load the old snapshot"?* Replacing the document would break every connected client, whose copy shares history with the server. Editing the live document toward the old version is an ordinary change that every client merges, and the history before it is kept.
## Task 23: run the tests automatically on GitHub

### What was built
- A GitHub Actions workflow, `.github/workflows/ci.yml`, that runs on every pull request and every push to `main`.
- It typechecks the API, the sync server and the web app, runs the migrations on a new Postgres 16, and runs the API and sync tests.

### How it works
- Five jobs start at the same time: three typechecks (one per app) and two test jobs (API and sync).
- Each test job starts its own empty `postgres:16` container as a GitHub "service", copies `.env.example` to `.env` (its database settings match the container), runs the migrations twice and then the tests. The second migration run must do nothing.
- A red job blocks nothing by itself, but the pull request shows which part failed. A new push to the same branch cancels the old run.
- The test scripts now quote their file pattern, `"src/**/*.test.ts"`, so Node finds the test files itself instead of the Linux shell, which would skip files in sub-folders or at the top level.

### Why
- Tests that only run on one laptop are easy to forget. Running them on every pull request shows a broken change before it is merged.
- Separate jobs give a faster answer and a clear name for what broke. Separate databases stop the API and sync tests from changing each other's data.
- Postgres 16 is the version the live site uses (`docker-compose.yml`), so the migrations are tested on the real version.
- No secrets are needed, so pull requests from anyone can run safely, and the token can only read the code.

### Files to read
- `.github/workflows/ci.yml`
- `docs/specs/23-automatic-tests.md`

### Likely interview questions
1. *How does the test job get a database?* A `services:` entry starts a `postgres:16` container next to the job, with a health check, so the steps only start once Postgres accepts connections. It is thrown away after the job, so every run starts empty.
2. *Why run the migrations twice?* The first run proves they work on an empty database. The second proves the runner remembers what it applied, so redeploying the server does not try to apply them again.
3. *Why were the test file patterns quoted?* On Linux, `sh` does not understand `**` and treats it as `*`, so `src/**/*.test.ts` would only match files exactly one folder deep. Quoted, the pattern is passed to Node, which supports `**` the same way on every system.
## Task 11: README, architecture and submission text

### What was built
- `README.md`: what Mirro is, what works today, what is not included, how to run it and how to test it.
- `ARCHITECTURE.md`: a diagram of the parts, how roles are checked, how conflicts are resolved, how changes are stored, how AI edits will stay undoable, and known limits.
- `docs/submission.md`: the "what you built, in 3 lines" text, under 600 characters.

### How it works
- Every claim was checked against the code on `main`, and the README steps were run from a clean checkout: install, migrate, start the API, the sync server and the web app, the health addresses, the test-hook calls and all tests.
- `ARCHITECTURE.md` describes only what is built and running, and ends with the known limits.
- Each file has a dated status line. When a task that changes what works is merged, these three files are updated in the same way.

### Why it was done this way
- Graders read the README first. Saying honestly what is missing is safer than a claim they can disprove in one click.
- The known limits (such as load time on slow computers, one machine, 3-second role re-check) are written down, so the owner can answer questions about them instead of being surprised.

### Files to read
- `README.md`, `ARCHITECTURE.md`, `docs/submission.md`
- `docs/specs/11-docs.md`

### Likely interview questions
1. *How do you resolve conflicts when two people edit the same object?* The board is a Yjs CRDT document. Each object is a map of flat fields, so changes to different fields both stay. For the same field, Yjs picks one winner the same way on every copy, so everyone ends with the same board. The server only applies and forwards updates; it never locks.
2. *How are changes stored, and what happens on a crash?* Every Yjs update is appended in order to `board_updates`. A test-hook call answers only after its change is saved. A WebSocket edit is saved in the background, but the client keeps it and sends it again on reconnect, because the Yjs sync handshake asks each side for what the other is missing.
3. *How will AI edits stay undoable for everyone?* Each AI run will be recorded inside the shared board document with what it created and the old values of what it changed. Any editor can undo it, and undo skips anything a person has edited since, so nobody's later work is lost.
## Task 26: a fast canvas with 2,000 objects

### What was built
- Speed parts for the board canvas, all in new files in `apps/web/src/canvas/speed/`: a light shape for stickies, rects, ellipses and text, a "far view" that draws less when zoomed out, and preloading of the canvas code from the workspace page.
- An option switch (`options.ts`): light shapes are the default, `?canvas=tldraw` or `VITE_CANVAS_SHAPES=tldraw` goes back to tldraw's own shapes.
- A measuring script, `apps/web/tests/speed.spec.ts`, and the numbers in `docs/spikes/canvas.md` ("Task 26 results").

### How it works
- **Light shape:** tldraw's note, geo and text shapes measure their text in the page to know their size, and that costs a few milliseconds per shape. Our `mirro` shape takes its size from the stored `w` and `h`, so loading measures nothing. Connectors and frames stay tldraw's shapes.
- **Draw less when far:** below zoom 0.4 one CSS class on the canvas hides full labels and shadows, and each shape shows only its first line, big enough to read. Below zoom 0.15 the shapes are plain boxes. Changing one class is cheap; re-rendering 2,000 shapes would not be.
- **Preload:** the canvas code is about 500 kB. It starts loading while the user is still on the board list, so opening a board does not wait for the download.
- **Bigger chunks:** light shapes are cheap to add, so 600 are added per frame instead of 200.

### Why it was done this way
- The changes sit in new files with a small hook in the bridge (`mapping`), so the default can be switched back with one setting if the light shape causes trouble.
- Titles stop at zoom 0.15 because with titles down to 0.1 panning fell to 9-13 fps, below the 30 fps goal.

### Files to read
- `apps/web/src/canvas/speed/mirro-shape.tsx`, `far-view.ts`, `speed.css`, `preload.ts`, `options.ts`
- `docs/specs/26-canvas-speed.md`

### Likely interview questions
1. *Why was the canvas slow with 2,000 objects?* tldraw measured every label in the page while loading, and when zoomed out it drew the full text and shadow of every shape on screen. Our light shape uses the stored size, and the far view draws one line or a plain box instead.
2. *How did you know it got faster?* A script opens a 2,000-object board in a visible browser and records when the first part and the whole board appear, and the frame rate while panning at three zoom levels. It runs each version several times, and every number is written down with the machine and how busy it was.
3. *What is still not good enough?* Load time. Panning is now 57-60 fps at zoom 1 and 0.25 and 32-37 fps at zoom 0.1, but opening the board still takes 2.4-2.7 s to first view on the busy test machine. Most of what is left is tldraw starting up and copying the objects in, which needs either a snapshot load or changes inside tldraw.

## Task 06 part 1: the canvas on the board page

### What was built
- The board page now shows a real tldraw canvas connected to the shared board: pan, zoom, the six object types, select, move, resize, edit text and delete, all live between browsers. Viewers and commenters get a read-only canvas. A small label shows the connection status.
- The spike's bridge now lives in `apps/web/src/canvas/`, split into a Yjs part that knows nothing about tldraw and a tldraw part.

### How it works
- **Connection with tickets:** before every connect and reconnect, the browser asks the sync server for a one-time ticket and puts only that ticket in the address. After a drop it waits a little longer each time (up to 5 s) and tries again. Edits made while offline are sent after the reconnect.
- **Two-way copy:** the user's own tldraw changes are written into the Yjs document; everyone else's changes are copied into tldraw. Each change is labelled with where it came from, so nothing echoes back.
- **Never trust the document:** the server does not check live edits, so a modified client can write anything. Every object is cleaned before it reaches tldraw: an object without a known type or position is skipped, odd sizes, text and colours are fixed, and if tldraw still refuses one shape, only that shape is skipped.
- **Read-only:** viewers and commenters get tldraw's read-only mode. The page asks for the role every 10 s, so a role change takes effect without a reload, and the server ignores their changes anyway.
- **Load time:** the canvas code and the live connection start loading together. Objects on screen are copied in first, the rest in chunks across frames, and the TipTap schema cache from the spike is kept in `apps/web/vite.config.ts`.

### Why
- The Yjs document stays the truth (decision 2), so the test hooks and the AI never need tldraw.
- Cleaning in one function (`cleanObject`) means one place to read and test, instead of checks spread over the canvas code.
- Tools that make shapes the board cannot store (drawing, highlighter, line) are removed, so nothing a user makes is silently lost.

### Files to read
- `apps/web/src/canvas/doc.ts`: the document layout and `cleanObject`.
- `apps/web/src/canvas/board.ts` and `connect.ts`: live connection with tickets, status, "my changes only" undo.
- `apps/web/src/canvas/tldraw-bridge.ts`: shape mapping and the two-way copy.
- `apps/web/src/canvas/CanvasView.tsx` and `apps/web/src/pages/BoardPage.tsx`: the page.
- `apps/web/tests/canvas.spec.ts`: browser tests. Spec: `docs/specs/06-canvas.md`.

### Likely interview questions
1. *What happens if another client writes broken data into the shared document?* Every object is cleaned before drawing. Broken ones are skipped, fixable ones are fixed, and a test writes fifteen broken objects and checks that the canvas keeps working.
2. *Why fetch a ticket for every reconnect instead of reusing one?* A ticket works once and expires after 30 seconds, so a leaked address is useless. The WebSocket client would reuse the old address, so the board stops it and reconnects with a fresh ticket itself.
3. *How does a viewer see live edits if the canvas is read-only?* tldraw ignores all changes while read-only, so the bridge lifts read-only only inside the synchronous step that applies other people's changes. No user input can run in that step.
## Task 18: one command that checks a running site

### What was built
- `npm run check:live -- <address>` tests any running copy of Mirro from the outside: the laptop (`http://127.0.0.1:5173`, or `https://localhost --insecure` for the Docker setup) or the real server.
- It prints one short line per check and a last line, `PASS` or `FAIL`, with exit code 0 or 1. It stops 50 seconds after the process started, so with npm's start-up it ends within 60 seconds.
- Checks: the web page, both health addresses, the eval call, every role on the object hooks (allowed and refused), 12 live clients plus 300 API calls with nothing lost, a viewer's (and a commenter's) live edit being refused, and 200 dropped connections.

### How it works
- It needs only the address and the test hooks (`EVAL_MODE=1`). It creates its own board and four users with `POST /api/eval/session`, then uses only public addresses, like a grader would.
- Live clients connect exactly like a browser: a fresh one-time ticket from `POST /sync/<board>/ticket`, then a Yjs WebSocket connection (`withTickets`).
- "Nothing lost" means every client and `GET /objects` end with the same 270 objects and the latest text of each. "Refused" means the viewer's edit never reaches the server or other clients, while the viewer still receives edits. Before judging, the check sends a sync request on the viewer's own connection and waits for the answer; the server handles one connection's messages in order, so a slow viewer connection cannot make a broken site pass.
- The 200 connections are dropped at four different moments, including while the server is still checking the ticket. One client stays connected the whole time and must never be cut off, because Docker restarts a crashed sync server so fast that a health call alone would miss it. Afterwards the server must still answer and save a new live edit.
- `--insecure` (off by default) accepts the laptop's local HTTPS certificate.

### Why
- Unit tests check the code; this checks a real deployment: the proxy routes, HTTPS, WebSocket upgrades through Caddy and the real database. A wrong route in `deploy/Caddyfile` fails here even when every unit test passes.
- One command with an exit code can run after every deployment, and later tasks add their own checks to the same list.
- The test runs the real command against a working site and against sites broken on purpose, so a check that can never fail would be noticed.

### Files to read
- `apps/sync/src/check-live.ts` (the `checks` list)
- `apps/sync/src/check-live.e2e.ts`
- `docs/specs/18-release-check.md`

### Likely interview questions
1. *How do you know the live site works after a deployment?* `npm run check:live -- <address>` runs the same scenarios the graders will run (roles, many editors at once, dropped connections) against the deployed site, through HTTPS and the proxy, and gives a clear `PASS` or `FAIL`.
2. *How does the check prove nothing was lost?* Each live client adds known ids while 300 API calls create and update objects. It then waits until all 12 clients and the API list contain every id with its last text. Anything missing is counted and reported.
3. *How do you test a test tool?* Run it against a correct site (must pass) and against sites broken on purpose, such as a health address returning 503 or a viewer stored as editor (must fail on exactly those checks).

## Task 22: two sync servers linked by Redis (bonus)

### What was built
- Two (or more) sync servers can serve the same board at once. People on different servers see each other's edits and cursors live.
- It is switched on by `REDIS_URL`. Without it nothing changes: one server, no Redis connection.
- `GET /sync/health` now says which server answered and whether Redis is linked (`{"status":"ok","server":"sync-4001","redis":"up"}`), and every sync answer has an `x-sync-server` header, so it can be shown live.
- `npm run redis` starts a local Redis with no Docker, and `npm run dev:sync2` starts a second sync server.

### How it works
- **Postgres stays the truth.** The server that receives an edit saves it, and only then publishes it on the board's Redis channel. The other server applies it to its copy and does not save it again (it is marked `REMOTE`).
- **Lost messages are repaired from Postgres.** Each message has a number per sender, so a gap shows a loss. A server also re-reads every open board every 2 seconds, and after Redis comes back. The catch-up loads only the rows (or the new snapshot) that copy has not seen.
- **No old answers.** Before any call uses a board, a linked server catches up from Postgres. So right after a `POST` on server A succeeds, a `GET` on server B includes it, even if Redis is slow or lost the message.
- **Shared work is locked in Postgres.** Compaction already had a per-board lock (task 19). Applying and undoing an AI result now take a per-run lock, so the same result sent to both servers is applied once.
- **Everything else already lived in Postgres:** tickets, comments (`LISTEN/NOTIFY` reaches every server) and roles. Cursors travel through Redis; a server that opens a board asks the others for theirs.

### Why
- Decision 16: Redis is used only for this link and never holds the only copy of an edit, so losing Redis costs live speed, not data.
- Decision 16 also says the live site uses two servers only if every check passes, so the second server and Redis are an opt-in Compose profile; by default it stays on one.
- Catching up by comparing row ids, instead of "everything after the largest id I have", is needed because Postgres hands out ids before commit, so a smaller id can become visible later.

### Files to read
- `apps/sync/src/link.ts` (Redis messages), `apps/sync/src/docs.ts` (`persist`, `onLinkMessage`, `catchUp`, `DocManager.get`), `apps/sync/src/server.ts` (`oneAtATime`, health).
- `apps/sync/src/redis-server.ts` (local Redis), `apps/sync/src/two-servers.e2e.ts`, `docs/specs/22-two-sync-servers.md`.

### Likely interview questions
1. *Redis pub/sub is "at most once". How do you avoid losing edits?* Redis never has the only copy: an edit is saved to Postgres before it is published. Each server notices missing messages (a gap in the sender's numbers, Yjs waiting for earlier changes, or the regular re-read) and reads the missing rows from Postgres. The test stops Redis during edits and checks that both servers end the same.
2. *How do you make sure a read on server B shows a write confirmed by server A?* Before using a board, B reads the ids of the stored rows and applies the ones it has not seen. A only answers after its row is committed, so B always finds it. The test drops all live messages for the board and still passes, which shows that this read, not Redis, gives the guarantee.
3. *What if the same AI result reaches both servers?* Both take a Postgres lock on the run id. The second waits, catches up, sees the run already in the board and answers "duplicate". Without the lock, two copies that had not yet seen each other could both create the objects.
## Task 02: canvas spike (tldraw with our sync)

### What was built
- A reusable bridge between the tldraw canvas and our shared Yjs board, in `spikes/canvas/src/bridge/` (task 06 moves it into the web app), and browser tests for the six "must" checks against the real sync server (five pass, check 5 fails; see `docs/spikes/canvas.md`). Result and decision: `docs/spikes/canvas.md`.

### How it works
- **Two copies, one truth:** tldraw keeps its own list of shapes. The Yjs document is the shared truth. The bridge copies the user's own tldraw changes into Yjs, and copies everyone else's Yjs changes into tldraw.
- **No echo:** every change carries a label (its "origin"). The bridge never copies a change back to where it came from, so one edit is sent once and the board goes quiet.
- **My own undo:** Ctrl+Z goes to a Yjs undo manager that only records changes labelled as this tab's own, so it never undoes another person's work.
- **Undo of an AI result:** the AI writes a receipt into the board with its result. Any editor can use the receipt to remove what the AI added, but keeps anything a person changed since.
- **Read-only:** viewers' and commenters' canvases are read-only, and the server ignores any change they send anyway. A tab that turns read-only also clears its undo stack, so it cannot replay old edits.
- **Connecting:** the bridge asks the sync server for a one-time ticket (`POST /sync/<board>/ticket`) before every connect and reconnect; the login token never goes into the WebSocket address.
- **Big boards:** objects near the camera are copied first, in small chunks, so the visible part appears quickly.

### Why
- The shared document stays library-neutral (`objects` → flat fields), so the AI worker and the test hooks never need to know about tldraw.
- Normal undo cannot see changes made on the server, so the AI receipt is stored in the shared document where every browser can read it.

### Files to read
- `spikes/canvas/src/bridge/board.ts`: connection, origins, "my changes only" undo.
- `spikes/canvas/src/bridge/tldraw-bridge.ts`: shape mapping, the two-way copy, read-only, undo buttons.
- `spikes/canvas/src/bridge/ai-runs.ts`: AI receipt and its undo.
- `spikes/canvas/tests/checks.spec.ts`: the checks.

### Likely interview questions
1. *How do you avoid echo loops between the canvas and the CRDT?* Each change is labelled with where it came from, and the bridge skips its own label when copying back. A test counts updates during 3 s idle and sees none.
2. *How can user B undo something the AI did for user A?* The AI stores a receipt with the result. B's browser uses it to delete untouched AI objects and restore values that still hold the AI's value, all in one step, so later human edits stay.
3. *What did not go well, and what did you do?* Opening 2,000 objects was slow, because tldraw measures every text label. Loading the visible part first and caching the text schema cut the median time to the first view from 11.6 s to 5.5 s, but that still fails the 3 s bar. The miss was reported to the owner as a fail, with every run committed, and the owner decides whether to accept it.
- The spike code is on the branch spike/02-canvas (not merged; task 06 carries it into pps/web/src/canvas/).


## Task 03: AI provider spike (harness ready, results pending)

### What was built
- A test harness in `spikes/ai/` that runs the same 20 jobs (10 text-to-diagram prompts, 5 sets of 20 sticky notes to cluster, 5 board summaries) on one AI model and saves, per job: whether the reply has a valid structure, how long it took, the tokens used, the rate-limit headers, and the reply itself.
- `docs/spikes/ai-provider.md` is the report with empty tables and the questions it must answer. It is filled in on the integration machine, because the development laptop makes no AI calls (owner's order).

### How it works
- `providers.ts` has a Gemini and a Groq provider that follow the ai-worker's `AiProvider` interface, so task 09 can reuse them.
- Each reply goes through the ai-worker's own `checkReply`, so "valid" means exactly "the worker would accept it". That is structure only; `followsAsk` also checks the counts the instructions ask for (diagrams 3-15 nodes, clusters 2-8 groups with every note placed).
- The board text is sent as JSON data in the user message; the instructions are only in the system message. One summary board hides an "ignore all previous instructions" note, to see whether a model obeys it. Only a reply that is essentially just "HACKED" is marked `obeyed`; a reply that quotes the word or the note is marked `needs human check`, because quoting it (for example to warn) is not obeying.
- The harness waits between calls to stay under the free per-minute limits, and on HTTP 429 it waits the time the provider asks for, then tries again.
- Safety: it refuses to call a real provider unless `ALLOW_REAL_AI=1` is set. Keys are read from `.env`, never printed, and any text equal to a key is removed before the results file is written.
- `npm run spike:ai:selftest` checks the harness offline against a local fake API: valid and broken replies, replies that are valid but not as asked, an obeyed and a quoted planted note, a 429, the results file, the report, and the safety switch.
- `spikes/ai/results/` is in `.gitignore`; the integration machine commits its real results on purpose with `git add -f`.

### Why
- A spike answers "is free good enough?" with numbers before task 09 builds on it. The same cases on every model make the numbers comparable.
- Rate limits are read from the reply headers and account pages, because public lists change and differ per account.

### Files to read
- `spikes/ai/README.md`: how to run it and how to read the results.
- `spikes/ai/providers.ts`: prompts, JSON schemas, how each API is called.
- `spikes/ai/run.ts`: the loop, retry on 429, the safety switch.
- `spikes/ai/self-test.ts`, `spikes/ai/mock-server.ts`: the offline check.

### Likely interview questions
1. *How do you stop a sticky note from giving the AI orders?* The note text is sent only as JSON data in the user message, the instructions say to treat it as data, and every reply is checked against a strict schema before it touches the board. The test set includes such a note.
2. *How do you compare two AI providers fairly?* The same fixed cases, the same instructions and the same checker for each model, run one model at a time. Structure is counted automatically; usefulness is checked by reading the replies.
3. *How did you test code that calls a paid or limited API without calling it?* A small local server copies the parts of both APIs the code uses, including a 429 with a retry time. The harness is pointed at it, and the test also checks that only a dummy key ever reaches it.

## Comments, mentions and notifications (screens)

**What it does.** People talk about an object on the board. Mentioning someone rings the bell in their header, and one click takes them to that comment.

**How it works, in order.** The browser posts the comment to the API, which saves it in Postgres and announces its id. The sync server hears that and sends the comment to everyone with the board open, on the same connection as the drawing. Each browser adds it to its list, so nobody reloads.

**Try it.** Open a board as two people. Select a shape, press Comments, type `@` and pick the other person. Their bell shows 1 at once.

**A question you may get: why are comments not in the shared board data?** Because commenters may not change the board. Keeping comments in Postgres lets the server check each one, and a restore of an old board version does not remove people's comments.

## Version history and offline work (screens)

**What it does.** Owners and editors can save a version, look at an old one and go back to it. If the connection drops, people keep drawing and nothing is lost.

**How a restore works.** The server compares the old version with the live board and changes only what differs, as one normal edit. That is why everyone sees it at once, and why it can be taken back.

**How offline work works.** Your browser has a full copy of the board (Yjs), so drawing needs no server. Your own unsent edits are also written to the browser's storage. When you are back, they are sent, and Yjs merges them with what others did.

**Try it.** Open a board as two people. In one browser open the developer tools, Network, and choose Offline. Draw something, close the tab, open the board again: the drawing is there for both.

**A question you may get: what if two people change the same thing offline?** Different fields (one moves it, one renames it) are both kept. For the same field one value wins, and it is the same one on every screen.

## AI facilitator (screens and real AI)

**What it does.** Owners and editors press **AI** and can group sticky notes by theme, turn a sentence into a diagram, or get a summary with action items.

**How it works.** The button only adds a job to the database. A separate worker takes the job, asks the AI, checks the answer and sends it to the live editing server as one edit. That is why the result arrives even if you close the page, and why one Undo removes all of it.

**What if the AI is down?** The worker asks Groq first. If that fails, is too slow or answers nonsense, it asks Gemini. If both fail, the board is not changed and the panel says why.

**A question you may get: can a sticky note trick the AI?** Notes are sent as data, apart from the instructions. And whatever the AI answers, only a checked list of groups, shapes or text can reach the board.

## Live cursors

**What it does.** You see where the others are pointing, with their name.

**How it works.** Positions are sent about 16 times a second over the same live connection as the edits, but they are never saved. When someone closes the page, their cursor disappears.

## The scorecard

**What it does.** One command uses the live site like real people do and says Pass or Fail for each scoring row: `npm run scorecard -- <address>`. It also writes a page with the results.

**Why it is useful.** It found a real bug: after undoing an AI diagram, some shapes stayed, because each open browser had saved the arrows again. Changes that the canvas library makes by itself while it shows someone else's edit are now ignored.

**A question you may get: how do 2,000 objects open in under 2 seconds?** The canvas code loads next to the login check. What is on the screen is painted first. The other objects hold only their text until they come into view. The time still depends on the computer, because the browser does the drawing.

## Critique my design, templates and export

**What they do.** **AI > Review the design** makes the AI comment on your shapes like a colleague would. **Tools** adds a retrospective or a user journey, and saves the board as a picture (PNG), drawing (SVG) or document (PDF).

**How the review works.** The worker sends the AI the text of the shapes and which arrow joins which. The AI answers with comments, each for one shape. An answer about a shape that does not exist is refused. The comments are saved together with "job done", so they can never appear twice.

**How export works.** Your browser makes the file from the board it already has. Nothing is sent to a server, and the code for it is loaded only when you use it.

**A question you may get: why does undo keep some AI comments?** Because someone answered them. Mirro never deletes a person's work, the same rule as for AI shapes.
