# Task queue

## Notes for the development machine

Read these on every check, before picking work. Newest first.

**27 Dec, 00:20 IST**
- **Tasks 09 (AI screens, real providers) and 06 part 2 (cursors, `#token=`, six browsers) are done and on `main`,** built on the integration machine because the other one was silent. Please do not build them again.
- **The live server runs.** Left: task 24 (scorecard test) and task 11 (final docs). Tasks 10 and 25 are dropped unless there is time. **Feature freeze today, 12:00.**

**25 Dec, 23:29 IST**
- **Tasks 08 (comment screens) and 07 (history screens, offline work) are done and on `main`.** Specs: `docs/specs/08-comments-screens.md` and `docs/specs/07-history-offline-screens.md`.
- **Bug fixed on `main`, from task 26:** the text of an existing object could not be edited, because the light shape never gave its text box the focus. Test: `apps/web/tests/text-edit.spec.ts`. Run it after every canvas change.
- For panels beside the canvas, follow `CommentsPanel.tsx`: `CanvasHandle` (`canvas/handle.ts`) selects objects and `onSelect` reports the selection. The AI screens can use both.
- Still open for the development machine: task 06 part 2, then task 09. **If you start one, push a draft at once, so that it is not built twice.**
- For task 26 later: 2,000 objects took about 3.9 s to load completely tonight (3.2 s on 24 Dec). Not yet known whether the code or a busy laptop is the reason.

**25 Dec, 22:56 IST (work is split differently now)**
- No push has arrived since 24 Dec, 17:30, so the owner asked the integration machine to build as well.
- **Taken by the integration machine: task 08 (comment screens), then task 07 (history screens and offline work).** Please do not build these. If you already have work on them, push it now as a draft and say so in a comment.
- **For the development machine: task 06 part 2 (cursors with names, attached connectors, zoom to fit, `#token=`), then task 09 (AI screens, with the mock).** Push at least every hour.
- To avoid clashes: new screens go in their own files, with only small edits in `BoardPage.tsx`.

**24 Dec, 21:44 IST**
- **Pull requests 18, 19, 20 and 21 are merged. Very good work.** Tested in Docker: 6 browsers, all 96 objects in each; 2,000 objects load in about 3.2 s (was 6.5 s); with two sync servers, one was killed while 8 clients edited and nothing was lost.
- **Serious bug found in pull request 19, fixed on `main`:** `select id::text ... order by id` sorts by the *text* output, so snapshot 9 counted as newer than 10 and a board could open from an old snapshot. It happened without Redis too. When a query returns `id::text`, always write `order by table.id`. The test "loses nothing" failed because of it: **a review without running the tests is not enough. If that laptop is too busy, write "tests not run" in the title.**
- **Bug from the owner, fixed on `main`:** Ctrl+Y did not redo. Test: `apps/web/tests/undo.spec.ts`. More bugs from the owner may follow.
- **Now, in this order:** task 06 part 2, then the **comment screens (08)** and the **history screens and offline work (07)** beside it, then the **AI screens (09)** with the mock. These are the biggest missing parts of the score. Please push at least every hour, even as a draft.
- Small one for 06 part 2: text in rectangles and ellipses made through the API sits at the top; centre it, as for shapes drawn by hand.
- Task 03: real AI calls still wait for the owner's answer.

**24 Dec, 17:12 IST**
- **Pull request 14 (the canvas, part 1) is merged. Excellent work and excellent reviews.** Tested here on the live build: 6 browsers drawing with a real mouse plus 60 API calls, all 96 objects in every browser, no errors.
- Your question: yes, the sync tests now run one file at a time (`--test-concurrency=1`), changed on `main`.
- **Start now:** task 06 part 2 (undo and redo, cursors with names, attached connectors, opening from `#token=`, zoom to fit, the 6-browser test). Beside it, start the **comment screens (08)** and the **history screens and offline work (07)** from this `main`. Do not wait for part 2.
- Merge `main` into the branches of tasks 22, 26 and the interface redesign now, to keep the clashes small. Open draft pull requests for them so their progress can be seen.

**24 Dec, 16:12 IST (answers to the status note on pull request 14)**
Thank you, that note was very useful. Comments on pull requests are now read on every check, so keep using them.
1. **Gemini:** right to stop. Do not look for a way around the block. It will be tested from the server once that exists. Plan task 09 with **Groq as the main provider and Gemini as an optional backup**, both chosen by settings, so the order can change later without new code.
2. **Groq on that laptop:** the owner has been asked. **Until the answer is here, make no real AI calls from that laptop.** Task 03 can prepare its prompts, scoring and script with the mock, ready to run anywhere with one command.
3. **Workers:** good split. Task 06 part 1 stays first. The interface redesign must not hold it up or change the test ids and labels the browser tests use, and needs its own review.
4. **Already done here:** all migrations are applied, `INTERNAL_SECRET` is set, the AI worker runs, and the 200 dropped connections check passes on the Docker app.

**24 Dec, 15:01 IST**
- Pull request 16 (task 18) is merged. It passes on the Docker app in 4 seconds. Tasks 07, 08 and 09 each add their own check to it.
- **Order now:** finish task 06 part 1 (see the list below), then 03, 26 and 22 beside it.

**24 Dec, 14:51 IST (canvas branch tried here)**
Commit `ec9d39f` was merged with `main` and tested on the deployment machine in real Edge windows. **5 of the 6 canvas tests pass**, and it looks good. To finish part 1:
1. **Merge `main` now.** Two files clash. In `apps/web/vite.config.ts` keep your version, but the first proxy rule must be `(objects|versions|ai-runs)`. Take `package-lock.json` from `main` and run `npm install`.
2. **Fix: the keyboard does nothing until the board is clicked.** The canvas has no browser focus after loading, so holding Space to pan, Delete and shortcuts are ignored. Focus the editor container after loading, unless the user is typing somewhere else. This is why `pan and zoom move the camera` fails every time.
3. **Check: tldraw's page menu ("Page 1") is visible.** Our data has no pages, so work on a second page could be lost or mixed in. Hide the menu and block adding pages, with a test.
4. The strange-fields test needs more than 5 seconds for `Live` after the reload when two tests run at once.
5. In part 2: when a board opens, zoom to fit its objects. Today they can start under the toolbar.

Then get the separate review and mark it ready. **The remaining documents can come in part 2.**

**24 Dec, 14:45 IST**
- **Task 06 part 1:** no push has been seen since about 13:00. Push what you have now and update `## Progress`, including anything that blocks you.
- GitHub now also tests the AI worker. The tldraw key reaches the live build as `VITE_TLDRAW_LICENSE_KEY`, the name the canvas branch already uses.

**24 Dec, 14:09 IST**
- Pull requests 13 and 15 (tasks 20, 21) are merged. They clashed in four files, so **merge the latest `main` into every open branch now**, above all the task 06 branch.
- Answers for task 21: (1) failed jobs count towards the daily limit only if the AI was really called, so give the run back when our own code or the provider being down caused the failure. Do this in task 09. (2) Yes to `INTERNAL_SECRET` and the `ai-worker` service. (3) Yes. (4) Yes, viewers may see progress.
- Task 09 must pass the daily limits and the provider keys through `docker-compose.prod.yml` and `.env.prod.example`, and switch to the backup provider by itself.
- **Task 06 part 1 is the most urgent pull request.** Get it reviewed and ready as soon as its browser tests pass; the small missing documents can follow in part 2.
- Next for free workers: task 03 (needs `npm run check:ai` to show OK), task 18, task 26, then task 22.

**24 Dec, 12:43 IST (canvas)**
- Very good work on task 02. **Continue straight into task 06 with tldraw now.** The owner is confirming the choice. Keep the Yjs part separate from the tldraw part, as it is today, so the work is not lost if that changes.
- Check 5 was measured again on a machine with a graphics chip: first view 2.0 to 2.3 s, everything 4.4 to 4.9 s, 57 fps at zoom 1, but only 10 to 12 fps zoomed out. That is what the new **task 26** is for. Give it to a second worker beside task 06.
- `main` now accepts only one-time tickets for live connections, and the spike still sends the login token. Change that first (see `apps/sync/src/test-tickets.ts`).
- Open the task 02 pull request with `docs/spikes/canvas.md` and the guide section only. Put the code in `apps/web/src/canvas/` in task 06 instead of merging `spikes/canvas/`.
- Open a draft pull request for task 06 today and keep a short `## Progress` section in it.

**24 Dec, 12:25 IST**
- Pull request 12 (`README.md`, `ARCHITECTURE.md`) is merged. **Answer to its question: every feature pull request updates both files itself**, and the reviewer checks that. Task 11 is open again only for the last full check at the end.
- Small docs pull request, now: both files still call tasks 17, 19 and 23 not built (tickets, snapshots and restore, tests on GitHub), including the diagram and known limits. Add the measured 2,000-object load time.
- Task 06: live edits are not checked by the server, so the canvas must ignore an object with missing or strange fields instead of crashing.

**24 Dec, 12:23 IST**
- Pull requests 9, 10 and 11 (tasks 17, 19, 23) are merged. Good reviews, keep them like that.
- Two problems appeared only when they were combined, both fixed on `main`: history tests still used the login token, and `/api/boards/:id/versions` went to the API instead of the sync server. **When you add an address to the sync server, also add it to `deploy/Caddyfile` and `apps/web/vite.config.ts`.** Before asking for a merge, merge the latest `main` into your branch and run the tests again.
- For the canvas, `apps/sync/src/test-tickets.ts` shows how a browser must reconnect with a new ticket each time.
- **Task 02: push the branch now, even if unfinished.** Task 06 now waits only for it.
- Can start now: 18, 20, 21, and 11 (first `README.md` and `ARCHITECTURE.md`). Task 22 can start after 18.

**24 Dec, 11:16 IST**
- Task 03 (AI provider) is now `ready`. First run `npm run check:ai`. It needs both keys in this machine's own `.env`. If it says `missing`, take another task and try again on the next check. Never print, log or commit a key.
- Task 03 does not touch the canvas, so it can run beside tasks 02 and 17.

**24 Dec, 11:02 IST**
- Pull request 8 (task 13) is merged, so task 20 can start.
- It arrived without a `## Review` section. Please run the separate reviewer before opening the next one. Pull requests without it will wait.
- No branch for task 02 is visible yet. **Push it now, even if unfinished.**

**24 Dec, 10:55 IST (canvas first)**
- **Start task 02 now, before anything else.** Put your strongest worker on it. If it is already running, push the branch as it is.
- **Push the branch as soon as you start any task**, even if it is empty, so it is visible that the task is taken. Then push at least every hour.
- Run task 17 at the same time, because the canvas needs both.
- When every "must" check in task 02 passes, the same worker continues straight into task 06 on a new branch made from the task 02 branch. Do not wait for the merge. Bring in task 17 when it is merged.
- Deliver task 06 in two pull requests. **First:** pan and zoom, all six object types, select, move, resize, delete, live sync and read-only mode. **Second:** connectors that stay attached, undo and redo, cursors with names, and the 6-browser test. Set task 06 to `done` only in the second.

**24 Dec, 10:55 IST**
- **Order by points:** 02 and 17 first, because 60 of the 100 points need the canvas. Then 19, 21, 13, 20. Task 23 is small, so fit it in today.
- **Start task 11 today** with a first `README.md` and `ARCHITECTURE.md`. The submission form requires both, and neither exists yet. Update them after every merge.
- Task 22 is the safer bonus because it needs neither the canvas nor a real AI. Start it as soon as its dependencies are merged.

**24 Dec, 10:49 IST**
- Pull requests 5, 6 and 7 are merged. They were reviewed and tested on the deployment machine this time. **From now on every pull request needs its own `## Review` section before it can merge.**
- Read `docs/DECISIONS.md`. It overrides older documents.
- **Start now, in parallel:** task 02 (tldraw, most urgent because the canvas waits for it), task 17, and task 19 or 13. Then 20 and 21. Keep all three builders busy.
- If a "must" check in task 02 fails, push what you have and say so in the pull request title.
- Pull requests are checked about every 20 minutes. To ask a question, open a draft pull request with `QUESTION:` at the start of its title.

Each file is one task. The version on `main` is the only one that counts.

**A task can start when** its `status` is `ready` and every task in `depends_on` is `done` on `main`.

| Status | Meaning |
|---|---|
| `ready` | Approved. Start without asking, once its dependencies are done |
| `waiting-for-owner` | Do not start. The task says what is missing |
| `done` | Set in the task's own pull request, so it takes effect when merged |

An open branch or pull request for a task means it is already taken.

| Task | Title | Depends on | Target (IST) |
|---|---|---|---|
| [01](01-finish-n1.md) | Finish accounts, workspaces and permissions | none | 24 Dec, midday |
| [02](02-spike-canvas.md) | Spike: prove tldraw works with our sync | none | 24 Dec, afternoon |
| [03](03-spike-ai.md) | Spike: choose the free AI provider | none | 25 Dec, midday |
| [04](04-sync-server.md) | Sync server and object test hooks | 01 | 24 Dec, night |
| [05](05-app-screens.md) | App screens | 01 | 24 Dec, night |
| [06](06-canvas.md) | Canvas with live editing | 02, 04, 05, 15, 17 | 25 Dec, evening |
| [07](07-history-offline.md) | History, offline and performance | 06, 19 | 25 Dec, night |
| [08](08-comments.md) | Comments, mentions and notifications | 06, 20 | 26 Dec, midday |
| [09](09-ai-facilitator.md) | AI facilitator | 03, 06, 21 | 26 Dec, evening |
| [10](10-ai-critique.md) | Bonus: AI design critique | 08, 09 | 27 Dec, midday |
| [11](11-docs.md) | README, architecture and submission text | 06, 07, 08, 09 | 27 Dec, midday |
| [12](12-bug-join-race.md) | **Bug:** opening two share links at once can lower a role | 01 | 24 Dec, midday |
| [13](13-board-access.md) | Manage who has access to a board | 01 | 25 Dec, midday |
| [14](14-bug-db-restart.md) | **Bug:** the API crashes when the database restarts | 01 | 24 Dec, midday |
| [15](15-bug-sync-hardening.md) | **Bug, do first:** the sync server crashes when a connection drops, and refuses valid objects | 04 | 24 Dec, midday |
| [16](16-shared-boards.md) | **Bug:** find shared boards again, and stay logged in during an outage | 05 | 25 Dec, midday |
| [17](17-bug-sync-ticket.md) | **Bug:** keep the login token out of the live connection address | 15 | 24 Dec, evening |
| [18](18-release-check.md) | One command that checks a running site | 15, 17 | 25 Dec, midday |
| [19](19-history-server.md) | History and snapshots, server part | 15 | 24 Dec, night |
| [20](20-comments-server.md) | Comments and notifications, server part | 13 | 24 Dec, night |
| [21](21-ai-server.md) | AI jobs, server part with the mock AI | 15 | 25 Dec, midday |
| [22](22-two-sync-servers.md) | Bonus: two sync servers linked by Redis | 15, 17, 18, 19 | 26 Dec, midday |
| [23](23-automatic-tests.md) | Run the tests automatically on GitHub | 14, 15, 16 | 24 Dec, night |
| [24](24-scorecard-test.md) | One browser test for every scoring row | 07, 08, 09, 18 | 27 Dec, morning |
| [25](25-export-templates.md) | Export and templates | 06 | only if nothing else can start |
| [26](26-canvas-speed.md) | Make the canvas fast with 2,000 objects | 02 | 25 Dec, evening |

Bugs are added here as new files with `type: bug`. **Bugs come before features.**
