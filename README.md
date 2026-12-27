# Mirro

Mirro is an online whiteboard for teams that edit together in real time. This repository holds the server parts, the app screens and the live setup.

> **Status (27 Dec 2026).** This file describes only what is merged on `main` and works today.
> The app works end to end: live canvas, comments, history, offline work and the AI facilitator.
> To see for yourself, run the [scorecard](#check-every-scoring-row-yourself).

## Feature status

| Requirement | Status |
|---|---|
| M1 Workspaces, roles, share links | Done |
| M2 Canvas: pan, zoom, six object types, select, move, resize, undo and redo per user | Done |
| M3 Realtime: CRDT sync, live cursors, 10+ editors, reconnect and offline edits | Done |
| M4 Snapshots, version history with restore, 2,000 objects in under 2 seconds | Done; the 2,000 objects are complete after 1.6 to 2.7 s on our laptop with an empty cache, depending on how busy it is ([all runs](docs/results/README.md)) |
| M5 Comments, mentions, notifications | Done |
| M6 AI: group notes, text to diagram, summary; live for everyone and undoable | Done |
| G1 Export to PNG, SVG and PDF; retro and user journey templates | Done |
| G2 Smooth panning at 2,000 objects | Done; 60 frames per second on our laptop |
| Bonus: two sync servers linked by Redis | Done, on at the live site |
| Bonus: AI "critique my system design" that leaves comments | Done |
| Bonus: voice to sticky notes | Not built |

Measured results: [`docs/results`](docs/results/README.md).

## Test logins

These accounts exist on the live site. They share one workspace with a sample board, "Start here: sample board".

| Email | Password | Role |
|---|---|---|
| `demo-owner@mirro.example` | `mirro-demo-2026` | Owner |
| `demo-editor@mirro.example` | `mirro-demo-2026` | Editor |
| `demo-commenter@mirro.example` | `mirro-demo-2026` | Commenter |
| `demo-viewer@mirro.example` | `mirro-demo-2026` | Viewer |

To see two people work together, log in as the owner in one browser and as the editor in a private window. Everybody can use these accounts, so do not put anything private there. Each account has 20 AI runs a day. You can also sign up with any email address; no confirmation is needed.

## What works today

**Accounts, workspaces and roles**
- Visitors who are not logged in see a front page with every feature; `/login` and `/signup` work as before.
- Sign up, log in and log out. Passwords are hashed with bcrypt and logins return a JWT that lasts 7 days.
- Create workspaces and boards, and see the workspaces and boards you belong to.
- A workspace owner invites people who already have an account, changes their role and removes them. Removing someone from a workspace also removes their roles on its boards. A workspace always keeps at least one owner.
- Four roles: owner, editor, commenter and viewer. A board role wins over a workspace role.
- A board owner creates share links for editor, commenter or viewer, with an optional expiry. A link never gives ownership and never lowers a role someone already has, even when two links are opened at the same moment.
- A board owner sees everyone with access, changes or removes their board role, and lists or deletes share links. A deleted link stops working at once.
- "Shared with me" lists the boards you reached by a link.
- The server checks the role from the database on every request. Role changes apply without logging in again.

**Live editing (server side)**
- A sync server keeps one shared [Yjs](https://yjs.dev) document per board. Browsers connect over a WebSocket, and every change reaches every open connection.
- Live cursors and names are shared through Yjs awareness.
- Viewers and commenters can watch the board, but the server drops their edits.
- An open connection re-checks its role every 3 seconds. A demoted user loses write access and a removed user is disconnected.
- Every change is saved to Postgres, so the board survives a server restart.
- The sync server and the API both keep running when their database connections are lost, and answer the next request.
- Bonus, on at the live site: with `REDIS_URL` set, two or more sync servers serve the same board. Edits and cursors cross between them through Redis, Postgres stays the only copy, and a lost Redis message or a stopped Redis is repaired from Postgres.

**Test hooks for graders** (only when `EVAL_MODE=1`)
- `POST /api/eval/session` creates a board with an owner, editor, commenter and viewer, and returns their tokens.
- `GET`, `POST` and `PATCH /api/boards/{board_id}/objects[/{id}]` read and change board objects (`sticky`, `rect`, `ellipse`, `text`, `connector`, `frame`). Changes made here go live in the shared document.

**AI facilitator**
- Owners and editors group sticky notes by theme, draw a diagram from text, or summarize the board, from the AI panel. Groq answers first and Gemini is the backup; tests use a mock.
- Editors start AI jobs with `POST /api/boards/{board_id}/ai/jobs`: cluster sticky notes into themed frames, turn text into a diagram, or summarize the board into a note. Members can follow a job's steps.
- A background worker (`apps/ai-worker`) runs the jobs. The result is applied by the sync server as one edit, live for everyone, also when the person who asked has left.
- "Critique my design" (bonus): the AI reads the shapes and arrows and leaves comments on the right shapes, marked as AI. An editor can take them back in one click; comments that people answered stay.
- Each other AI run is recorded in the board, and any editor can undo it with `POST /api/boards/{board_id}/ai-runs/{run_id}/undo`. What a person edited since stays.
- Daily limits per person and per site; the panel shows how many runs are left. Deleting a board does not give runs back.
- A crashed or stuck worker's job is picked up again, and a result is never applied twice.

**App screens** (React)
- Log in, sign up, workspaces, boards, a share dialog, joining by link and "Shared with me".
- One design system for every screen except the canvas: light, calm, one green accent, visible keyboard focus, and clear loading, empty and error states. It is described in [`apps/web/DESIGN.md`](apps/web/DESIGN.md) and built in `apps/web/src/theme.css`. Who it is for is in [`apps/web/PRODUCT.md`](apps/web/PRODUCT.md).

**Canvas** (tldraw, on the board page)
- Pan, zoom, the six object types (sticky, rectangle, ellipse, text, connector, frame), select one or many, move, resize, edit text and delete. Every change appears live in every other open browser and in the test hooks.
- Colours, fonts, sizes, fills, line styles, alignment and the order of shapes are shared too. While someone types in a shape, others see who.
- Undo takes back one whole gesture of your own and leaves other people's work alone.
- A board with 2,000 objects is complete in under 2 seconds on a normal laptop (measured on the live site: 1.7 to 1.9 s with an empty cache).
- Viewers and commenters get a read-only canvas and still see live edits. A role change applies within 10 seconds without a reload.
- A status label shows Live, Offline (reconnecting) or No access. The browser connects with a one-time ticket and reconnects by itself.
- Objects with missing or strange fields, which another client could write, are skipped or fixed instead of breaking the canvas.

**Comments** (panel beside the canvas)
- Comments on objects, replies and @mentions, live for everyone on the board. Objects with comments show a count.
- A bell on every page shows mentions; opening one goes to the board and highlights the comment. Comments stay readable when their object is deleted.

**Working together**
- Everyone's cursor is visible with their name. With the test hooks on, `/b/<board_id>#token=<token>` opens a board as a test account in that tab.

**Templates and export** (the Tools button)
- Retrospective and user journey templates, added beside existing work as one edit that one undo removes.
- Everyone with access can export the whole board as PNG, SVG or PDF.

**History and offline work**
- Owners and editors save a version, preview any version and restore it live for everyone. The board before a restore is saved as well.
- Drawing goes on without a connection. Unsent edits survive closing the tab and merge with other people's work later.

**Live setup**
- Docker Compose runs Postgres, migrations, the API, the sync server, the AI worker and Caddy (automatic HTTPS). Every service restarts by itself after a crash. See [`docs/DEPLOY.md`](docs/DEPLOY.md).
- `npm run check:live -- <address>` checks any running copy from the outside and ends with `PASS` or `FAIL` (see [Check a running site](#check-a-running-site)).

## Not included

Freehand drawing, pictures and email. Known limits are in [`ARCHITECTURE.md`](ARCHITECTURE.md#known-limits).

## Run it on your machine

You need **Node.js 22.12 or newer** (the live setup uses 24) and npm. Docker is not needed for development.

```bash
npm ci
cp .env.example .env        # Windows: copy .env.example .env
```

Open `.env` and set `JWT_SECRET` to a long random value. Never commit `.env`.

Then use three terminals from the repo root:

```bash
# terminal 1: a local Postgres with no Docker (data in ./.pgdata)
npm run db

# terminal 2: create the tables (once, and again after every new migration), then start the API
npm run migrate
npm run dev:api

# terminal 3: the sync server
npm run dev:sync
```

For AI jobs, also start the AI worker (it uses the mock AI unless `AI_PROVIDER` says otherwise):

```bash
npm run dev:ai
```

For the app screens, start the web dev server in a fourth terminal and open `http://localhost:5173`:

```bash
npm run dev -w @mirro/web
```

The web dev server sends `/api/boards/*/objects`, `/api/boards/*/versions`, `/api/boards/*/ai-runs` and `/sync/*` to the sync server and the rest of `/api/*` to the API, the same split as the live setup.

**Two sync servers linked by Redis (bonus, task 22, optional)**

```bash
# terminal 5: a local Redis with no Docker. On Windows the first run downloads redis-server into ./.redis;
# on Linux or macOS install redis-server first (for example: sudo apt install redis-server, brew install redis)
npm run redis

# add REDIS_URL=redis://127.0.0.1:6379 to .env, restart `npm run dev:sync`, then start the second server
npm run dev:sync2                              # port SYNC2_PORT, default SYNC_PORT + 1
WEB_SYNC=2 WEB_PORT=5174 npm run dev -w @mirro/web   # a second web dev server that uses the second sync server
```

`curl http://localhost:4001/sync/health` shows `{"status":"ok","server":"sync-4001","redis":"up"}`. A board opened on `http://localhost:5173` and on `http://localhost:5174` is served by two servers and stays the same live. Details: [`docs/specs/22-two-sync-servers.md`](docs/specs/22-two-sync-servers.md).

**Check that it runs**

```bash
curl http://localhost:3000/api/health    # {"status":"ok","db":true}
curl http://localhost:4000/sync/health   # {"status":"ok","server":"sync-4000","redis":"off"}
```

**Try the test hooks**

```bash
curl -X POST http://localhost:3000/api/eval/session
# copy board_id and editor_token from the answer, then:
curl -X POST http://localhost:4000/api/boards/<board_id>/objects \
  -H "Authorization: Bearer <editor_token>" -H "content-type: application/json" \
  -d '{"type":"sticky","x":10,"y":20,"w":100,"h":100,"text":"hello"}'
curl http://localhost:4000/api/boards/<board_id>/objects -H "Authorization: Bearer <editor_token>"
```

### Settings (`.env`)

| Setting | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | `postgres://mirro:mirro@localhost:5432/mirro` | Postgres used by the API and the sync server |
| `PG_PORT` | `5432` | Port for `npm run db`. If you change it, change `DATABASE_URL` too |
| `JWT_SECRET` | `dev-secret` (development only) | Signs login tokens. Must be the same for the API and the sync server. Without it both start with a known secret, so always set it. The live setup refuses to start without it |
| `API_PORT` | `3000` | API port |
| `SYNC_PORT` | `4000` | Sync server port |
| `WEB_PORT` | `5173` | Web dev server port. Avoid ports browsers block, such as 5060 and 5061 |
| `EVAL_MODE` | `1` in `.env.example` | `1` turns on `POST /api/eval/session`. Use it only on the site the graders test |
| `SYNC_REVALIDATE_MS` | `3000` | How often an open connection re-checks its role |
| `REDIS_URL` | empty | Links sync servers through Redis (task 22). Empty: one server, no Redis |
| `SYNC2_PORT` | `SYNC_PORT + 1` | Port of `npm run dev:sync2` |
| `SYNC_SERVER_NAME` | `sync-<port>` | Name shown by `/sync/health` and the `x-sync-server` header |
| `SYNC_CATCHUP_MS` | `2000` | With Redis: how often open boards are re-read from Postgres, in case Redis lost a message |
| `WEB_SYNC` | empty | `2` sends a web dev server to the second sync server |
| `INTERNAL_SECRET` | empty | Shared by the sync server and the AI worker. Empty turns the internal AI routes off |
| `AI_WORKER_PORT` | `4100` | AI worker health port |
| `AI_PROVIDER` | `mock` | Which AI the worker asks, in order: `mock`, `groq`, or `groq,gemini`. The real ones need `GROQ_API_KEY` and `GEMINI_API_KEY` |
| `AI_USER_DAILY_LIMIT`, `AI_SITE_DAILY_LIMIT` | `20`, `200` | AI jobs per person and for the whole site per UTC day |

Further AI worker settings (timeouts, retries, lease) are listed in [`docs/specs/21-ai-server.md`](docs/specs/21-ai-server.md).

If port 5432 is taken, set `PG_PORT` and the port in `DATABASE_URL` to a free one. If you already have Docker, `docker compose up -d postgres` starts the same database instead of `npm run db`.

## Test it

With the database running and migrated:

```bash
npm test                              # API, sync server and AI worker tests (node:test, real Postgres)
npm run typecheck -w @mirro/api
npm run typecheck -w @mirro/sync
npm run typecheck -w @mirro/ai-worker
```

Browser tests for the app screens use Playwright with Microsoft Edge. They start the API and the web dev server, or reuse them if they already run:

```bash
npm run typecheck -w @mirro/web
npm test -w @mirro/web
```

The two-server tests (`apps/sync/src/two-servers.e2e.ts`) start their own `redis-server` and are skipped with a message when none can be found; run `npm run redis` once on Windows to download it. To run every sync test with the link on, start `npm run redis` and run `REDIS_URL=redis://127.0.0.1:6379 npm test -w @mirro/sync`.

The tests cover the role table (allowed and refused), share links (including two links opened at once), member and board access changes, the test hooks, 12 live connections plus many API calls at once ending with the same objects, role changes on open connections, dropped connections, lost database connections and a sync server restart.

### Check every scoring row yourself
The latest results from the live site are in [`docs/results`](docs/results/README.md): all 7 rows pass.

One command uses the site like real people do, in browsers that stay hidden, and gives one Pass or Fail per scoring row. You need Node.js 22.12 or newer and Microsoft Edge (or Google Chrome: set `SCORE_BROWSER=chrome`).
```
git clone https://github.com/Codemigod-666/Mirror && cd Mirror
npm ci
npm run scorecard -- <address of the site>
```
It takes about two minutes and writes `apps/web/scorecard-report.html`, a page you can open and share. One row only: add `-g Realtime`. The site needs the test hooks (`EVAL_MODE=1`). The AI row makes three real AI runs. The speed row depends on your computer and connection.

Without installing anything: on GitHub, **Actions > Scorecard > Run workflow** (for people with write access to the repository; everybody can see the results). It leaves out the speed row.

### Check a running site

```bash
npm run check:live -- http://127.0.0.1:5173            # dev servers (API, sync and web running)
npm run check:live -- https://localhost --insecure     # the Docker setup on the laptop
npm run check:live -- https://<server address>         # the real server
```

It needs only the address, with `EVAL_MODE=1` on that site. It checks the web page, both health addresses, the eval call, every role on the object hooks, 12 live clients plus 300 API calls with nothing lost, a viewer's live edit being refused and 200 dropped connections. One line per check, then `PASS` (exit code 0) or `FAIL` (exit code 1), in under 60 seconds. `--insecure` accepts the laptop's local certificate and is off by default.

## Run the live setup

```bash
cp .env.prod.example .env.prod   # fill in POSTGRES_PASSWORD and JWT_SECRET
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build --wait
```

Details, including what has and has not been tested, are in [`docs/DEPLOY.md`](docs/DEPLOY.md).

By default this runs one sync server. Setting `COMPOSE_PROFILES=two-sync`, `REDIS_URL=redis://redis:6379` and `SYNC_UPSTREAMS=sync:4000 sync2:4000` in `.env.prod` adds Redis and a second sync server behind Caddy (task 22). The live site runs this way.

## Project layout

```
apps/api     accounts, workspaces, boards, roles, share links, test session hook (Fastify)
apps/sync    live editing over WebSocket and the object test hooks (Fastify, ws, Yjs)
apps/ai-worker  background AI jobs (Groq, Gemini or a mock); hands results to the sync server
apps/web     app screens (React, Vite) and browser tests (Playwright)
deploy/      Caddyfile and the web image
scripts/     local Postgres (dev-db.mjs) and the AI key check
docs/        spec, decisions, owner's guide, task queue and specs
```

How the parts fit together is in [`ARCHITECTURE.md`](ARCHITECTURE.md).

## AI usage log

AI tools wrote most of the code, tests and documents in this repository. The owner chose the product scope, the services and their limits, and the releases, supplied the accounts and keys, tried the app by hand and reported bugs.

| When (IST) | Tool | Used for |
|---|---|---|
| 22 Dec | GitHub Copilot | Co-author of the first commit: project skeleton, database schema, first plan |
| 23 to 24 Dec | Claude Code | Teaching and checking while the owner wrote part of the first API code (login, workspaces, roles); then the rest of the API, the spec and the task list |
| 24 to 25 Dec | AI coding agents on two laptops, working through task files and pull requests | Sync server, app screens, canvas, comments, history, AI jobs, Redis link. Pull requests from the second laptop were reviewed by another agent there and tested on the first one before the merge |
| 25 to 27 Dec | Claude Code | Offline work, AI screens, bug fixes, speed, design critique, templates, export, server setup, tests and documents |

**How the output was checked:** automatic tests on every push, browser tests with several people at once, the [scorecard](docs/results/README.md) on the live site, and hand tests by the owner. Examples of AI-written mistakes that this found: a board could open from an old snapshot because ids were sorted as text; undoing an AI diagram left shapes behind; letters typed right after a double click were lost.

**AI inside the app:** Groq (`openai/gpt-oss-120b`) answers first and Google Gemini (`gemini-3.5-flash-lite`) is the backup, for grouping notes, diagrams, summaries and the design critique. The text of the board, or the request, is sent to them when somebody presses an AI button, and only then. Tests use a mock.

## More documents
- [`docs/SPEC.md`](docs/SPEC.md): what Mirro must do.
- [`docs/DECISIONS.md`](docs/DECISIONS.md): what is decided.
- [`docs/GUIDE.md`](docs/GUIDE.md): the owner's guide, feature by feature.
- [`docs/WORKFLOW.md`](docs/WORKFLOW.md): how work is done in this repo.

## License
[PolyForm Noncommercial 1.0.0](LICENSE). You may read, run, change and share this code for any noncommercial purpose, such as study, research and hobby projects. **Commercial use is not allowed** without written permission from the owner. The organisers and judges of the hackathon may run and test it to evaluate it.

Libraries and fonts keep their own licences, for example the tldraw licence for the canvas and the SIL Open Font License for [Shantell Sans](apps/web/src/pages/landing/shantell-sans-LICENSE.txt).
