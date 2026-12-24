# Spike 02: tldraw with our sync

Date: 24 Dec 2026. Task: `docs/tasks/02-spike-canvas.md`. tldraw 5.7, Yjs 13.6, y-websocket 3.1, against the real `apps/sync` server and test hooks from `main` (`docs/specs/04-sync-server.md`).

## Decision

**Go with tldraw**, if the owner accepts the miss on check 5. *AI recommendation (not owner decision).*

Five of the six "must" checks pass. **Check 5 (2,000 objects) FAILS** against the bar I set: in all 3 runs the first view took 4.8-7.3 s (bar: under 3 s), and panning reached 46.7-57 fps at zoom 1 (bar: 50) and 17.9-24.7 fps at zoom 0.25 (bar: 30). The task rule says that a "must" that fails and cannot be fixed in 2 hours means switching to Konva. So by the rule as written, the result is **switch to Konva**, unless the owner accepts this miss. **The owner decides whether to accept the perf miss.**

Why I still recommend tldraw (this explains the miss; it does not turn it into a pass):
- The numbers come from a shared laptop (other workers running, CPU often 30-100% busy, headless browser without a GPU). They may be better on a normal machine, but that is not measured.
- The cause is known: tldraw measures the text of every shape when it builds its index. Two fixes in this spike already cut the first view from a median of 11.6 s to 5.5 s and the longest freeze from 7.0-8.5 s to 1.4-1.8 s (same laptop, same afternoon, `results/check5-runs.jsonl`). More ideas are under "Task 06 notes".
- At normal zoom tldraw draws only the shapes on screen, so editing a big board is close to the bar (46.7-57 fps).
- Konva has no editor. Selection, resize handles, text editing, connectors that follow shapes, keyboard shortcuts and read-only mode would all be built by hand. With tldraw, checks 1-4 and 6 pass with its own tools today.

## Results

Checks 1-4 and 6 come from `spikes/canvas/results/tldraw.json` (run 24 Dec 2026, last committed 14:55 IST, e32dc64; its `check5` entry is the last shipped run, 14:32 IST). Check 5 comes from every run in `spikes/canvas/results/check5-runs.jsonl` (24 Dec 2026, 14:04-14:50 IST); each run is appended and none is overwritten. Each check runs real browser tabs (headless Edge) against the real sync server and API, with tokens from `POST /api/eval/session`.

| # | Check | Result | How it was tested | Numbers |
|---|---|---|---|---|
| 1 | Two tabs stay in sync, no echo loops | **pass** | Editor A and owner B on one board. A creates a sticky, B edits its text, A drags it with the mouse. Then 3 s idle while counting saved updates in Postgres and Yjs updates per tab by origin. | A's create seen on B after 249 ms; B's text edit seen on A after 188 ms; A's 150 px drag fully seen on B after 1,237 ms. `board_updates`: 12 rows after the edits, still 12 after 3 s idle. Tab B counted exactly 1 local update (its 1 text edit) and tab A 11 (create + drag steps), so nothing echoes back. `GET /objects` matches both tabs. |
| 2 | Undo removes only my own change | **pass** | A creates a sticky and a rect, B creates a rect. A drags the sticky, then B edits its text. A presses Ctrl+Z twice, then Ctrl+Shift+Z. Then B presses Ctrl+Z. | 1st Ctrl+Z on A undoes A's move, and B's later text stays. 2nd Ctrl+Z removes A's rect, and B's rect stays. Ctrl+Shift+Z brings the rect back on both tabs. B's Ctrl+Z undoes only B's text. |
| 3 | AI batch of 20 undone in one step by another user, later work kept | **pass** | A asks for an AI result: 20 new stickies plus 2 existing stickies moved, in one transaction with a run record (`applyAiRun`, the function the AI worker will call). A then edits one AI sticky, connects a new sticky to another one, and moves a clustered sticky again. B, a different editor, undoes the run once. | 18 removed. 2 kept: the one A edited, and the one A's connector points to. 3 fields restored. 1 skipped (A had moved that sticky again, so A's later position stays). A second undo returns nothing. B's Ctrl+Z right after brings the AI result back. |
| 4 | Six object types map both ways, connectors stay attached | **pass** | All six types created through `POST /objects` (connector with `fromId`/`toId`) and read in tldraw on another tab. Then the same six created in tldraw and read through `GET /objects`. The rect is moved by `PATCH` and by a real mouse drag. | All 6 types match both ways (x, y, w, h within 2 px, text, connector ends). After `PATCH` and after the drag, the connector is drawn on the moved rect on both tabs, and `GET /objects` still shows `fromId`/`toId`. |
| 5 | 2,000 objects load and pan smoothly | **FAIL** | Board with 2,000 mixed objects (stickies, rects, ellipses, text, 100 connectors, 40 frames), saved by the server. A new tab opens it 3 times on the production build. The camera is then panned every frame for 3 s at zoom 1, 0.25 and 0.1. Bar: first view under 3 s, at least 50 fps at zoom 1 and 30 fps at zoom 0.25. 3 runs of the shipped setup, plus 3 baseline runs with both load fixes off. | Shipped setup, 3 runs (9 loads): first view 4.8-7.3 s (median 5.5 s), **bar missed in every load**. All 2,000 loaded after 8.5-11.3 s. Longest frozen moment 1.4-1.8 s. Pan at zoom 1: 46.7 / 57.0 / 48.7 fps (bar 50: missed in 2 of 3 runs). Zoom 0.25: 17.9 / 24.7 / 23.7 fps (bar 30: missed in all). Zoom 0.1 (whole board): 8.0 / 11.9 / 8.9 fps. All 3 runs: `pass: false`. Baseline without the fixes, 3 runs: first view 10.3-14.2 s (median 11.6 s), longest freeze 7.0-8.5 s. |
| 6 | Read-only for viewers and commenters | **pass** | An editor tab, a viewer tab and a commenter tab. In each read-only tab: drag, select + Delete, double-click + typing, the rectangle tool, and a direct write into the local Yjs document (as a modified client would do). | Nothing changes on the read-only canvas. The forged write is dropped by the server (no new `board_updates` row, the editor never sees it). `POST /objects` gives 403. Both tabs still receive live edits. |
| 7 | Licence | report | Read the official terms; see below. | |

Problems found and fixed during the spike (all in the bridge, so task 06 gets them):
- **Redo did nothing.** tldraw enables its redo action from its own history, which is empty because undo goes through Yjs. The bridge now enables undo/redo from the Yjs undo stacks.
- **Viewers saw an empty board.** tldraw ignores every shape change while read-only, including other people's. The bridge lifts read-only only inside the remote-change transaction, so no user input can get in.
- **Text height came back as 32, not 40.** tldraw computes text height from the font. The requested height is kept in the shape's `meta`.
- **Undo on a tab that turns read-only** (for example after a role downgrade) could replay old local edits. Going read-only now clears the undo stacks and blocks undo, redo and "undo AI result" (check 6b; it fails without the fix).
- **A quick edit right after "undo AI result" merged into the same undo step** (Yjs groups changes within 500 ms), so Ctrl+Z would bring the AI result back together with undoing the edit. The bridge now closes the undo step before and after the AI undo (check 3b; it fails without the fix).
- **Login token in the WebSocket address.** `main` now only accepts a one-time ticket (`POST /sync/<board>/ticket`). `SyncedBoard` fetches a fresh ticket before every connect and reconnect, and the page reaches the sync server through a same-origin `/sync` proxy like `apps/web`, because the sync server has no CORS.
- **Load time** (improved, but check 5 still fails). Objects nearest the camera are now copied first, in chunks of 200 per frame (connectors last). TipTap's schema is also cached, because tldraw rebuilt it for every label (`vite.config.ts`). Measured on the same laptop in the same hour: the first view went from a median of 11.6 s (10.3-14.2 s, both fixes off) to 5.5 s (4.8-7.3 s), and the longest freeze went from 7.0-8.5 s to 1.4-1.8 s. The time until all 2,000 are loaded barely changed (9.9-13.7 s off, 8.5-11.3 s on).

## How any editor can undo an AI result (simple English)

Normal undo (Ctrl+Z) remembers only what *you* did in *your* browser tab. An AI result is written by the server, so it reaches every browser as "someone else's change", and nobody's Ctrl+Z contains it.

So the AI writes a receipt into the board itself, in the same step as the result. The receipt says which objects it added, and for each object it moved or changed, the value before and after.

When any editor clicks "Undo AI result", their browser reads the receipt and, in one step:
- removes each object the AI added, **unless** someone has changed it since or something now points to it (for example a connector). Those stay, so nobody's work is lost;
- puts back each value the AI changed, **only if** it still holds the AI's value. If a person changed it again later, the person's value stays;
- marks the receipt as used, so the same result cannot be undone twice.

That one step is the editor's own action, so their Ctrl+Z brings the AI result back if they change their mind. Everyone sees the undo instantly through normal sync. Viewers and commenters cannot do it, because the server ignores their changes.

Code: `spikes/canvas/src/bridge/ai-runs.ts` (`applyAiRun` for the AI worker, `undoAiRun` for the browser).

## Licence (check 7)

Sources (read 24 Dec 2026): [tldraw licence page](https://tldraw.dev/community/license), [LICENSE.md](https://github.com/tldraw/tldraw/blob/main/LICENSE.md), [pricing](https://tldraw.dev/pricing), and the licence check in the tldraw source (`LicenseManager`, `LicenseProvider`).

- **Development needs no key.** `localhost`, `127.x` and `::1` count as development.
- **A public site needs a valid key.** Without one, or with an expired one, tldraw shows the editor for 5 seconds and then shows a blank canvas.
- **Free trial:** 100 days from when the key is issued, for evaluation, one per business. The key reports a hash of itself to tldraw's servers. A trial key stops at its end date with no grace period (other keys get 5 days). A key issued around 24 Dec 2026 ends around early April 2027, so it covers 31 Jan 2027 if it is issued now.
- **Hobby key:** given at tldraw's discretion, non-commercial projects only, and the "made with tldraw" watermark must stay visible.
- **Commercial licence:** contact sales; no watermark.
- **Is the hackathon site allowed until 31 Jan 2027?** With a trial key issued now: yes by date, but the trial is meant for evaluating tldraw. Whether a public hackathon demo counts as evaluation is for tldraw to say. With a hobby key: yes if tldraw approves it and the project is non-commercial, with the watermark shown.
- **How the key is set:** `<Tldraw licenseKey={...} />`, or the build variable `VITE_TLDRAW_LICENSE_KEY`. The key is checked in the browser, works offline and is not a secret.
- **Watermark:** shown with a hobby key; not shown with a trial or commercial key.
- **Risks:** the key depends on tldraw approving it. If the key expires or does not match the site's domain, the canvas goes blank after 5 s. Test the real key on the real domain before the demo.

## Task 06 notes

- Move `spikes/canvas/src/bridge/` into `apps/web/src/canvas/`. `doc.ts`, `ai-runs.ts` and `board.ts` do not depend on tldraw. `tldraw-bridge.ts` is the only tldraw-specific file. `src/tldraw.tsx` is spike-only (it exposes `window.spike` for the checks).
- Use: `const board = new SyncedBoard({...}); await board.whenSynced();` then `<Tldraw overrides={undoOverrides(board)} onMount={(e) => bindTldraw(e, board, { readOnly })} />`.
- Keep the TipTap schema cache from `spikes/canvas/vite.config.ts`. It fails the build loudly if a tldraw update changes the patched line. Report it upstream to tldraw.
- Document change: AI run receipts live in `doc.getMap('aiRuns')` next to `objects`. Add this to the sync spec when the AI task starts. The server's object hooks ignore it.
- Known limits of the mapping:
  - A sticky is a tldraw note, which is always square. A non-square size is kept in `meta`, but it is drawn square.
  - Shapes dropped into a frame keep page coordinates in Yjs. The bridge does not move remote shapes into frames.
  - Remotely created labels do not grow their shape until someone edits them (tldraw's `growY`).
  - **Deleting a frame.** tldraw deletes a frame together with the shapes inside it, but only the tab where a shape was dropped into the frame treats it as a child (remote shapes are not reparented). So if A drops a shape into a frame and B then deletes the frame, A's tldraw also deletes the shape locally while Yjs, B and the server keep it, and A is out of step until reload. If A deletes the frame, the shape is deleted for everyone, although on B it looked separate. Task 06 must decide what deleting a frame does to its contents and make the bridge do it in Yjs explicitly.
  - **Remote connector ends.** A connector's binding is made only when the connector itself arrives or changes. If it arrives before the shape it points to (possible with live edits, not on the first load, where connectors come last), it stays unattached until the connector is changed again. A loose end is stored only as the connector's box (x, y, w, h), so its direction is lost: an arrow drawn right-to-left or upwards shows left-to-right and downwards on other tabs. Bends are not synced.
- To speed up big boards further:
  - Load from a server snapshot (task 07).
  - Skip text measurement for shapes far off screen, or build the index lazily (needs a tldraw change).
  - Measure on a normal laptop with a GPU, not this shared headless one, before deciding that the bar cannot be met.
- The tldraw bundle is large (more than 500 kB minified). Lazy-load the board page.

## How to run

```
cd spikes/canvas
npm install
npx playwright test      # starts API, sync and a production build if they are not running
npx tsc --noEmit
```

It needs the worktree `.env` (ports and `DATABASE_URL`), `EVAL_MODE=1` for `/api/eval/session`, and the database migrations from `main` (`npm run migrate` at the root; the sync server needs the `sync_tickets` table). The page reaches the sync server through the `/sync` proxy in `vite.config.ts`. The results are written to `results/tldraw.json`, and every check 5 run is also appended to `results/check5-runs.jsonl`.

Check 5 only: `npx playwright test -g "2,000 objects" --repeat-each=3`. For the baseline, build with `SPIKE_TIPTAP_CACHE=0` into another folder, serve it with `vite preview`, and run with `SPIKE_WEB=<its url>`, `SPIKE_CHUNK=0` and `SPIKE_VARIANT="tiptap cache off, no chunking (baseline)"`. Variant runs go only to the `.jsonl` file.
