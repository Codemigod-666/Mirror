# Development workflow

Work is split across two machines, and GitHub is the handover point.

- **Development machine:** does the spikes, features, tests, documents and bug fixes listed in `docs/tasks/`.
- **Integration machine:** Docker, cloud, deployment, full-app tests and merging.

This guide is for the development machine. The deadline is Sunday 27 Dec 2026, 11:59 PM IST.

## Read first
1. `docs/SPEC.md`: what to build. If other docs disagree, the spec wins.
2. `docs/mirro-plan.html`: architecture and order of work.
3. `docs/tasks/README.md`: the task queue and which task can start.
4. `docs/N1.md` and `apps/api/src`: what already exists.

## Setup (once)
1. Clone the repo and run `npm ci`.
2. Copy `.env.example` to `.env` and set a long random `JWT_SECRET`. Never commit `.env`.
3. Terminal 1: `npm run db` (local Postgres, no Docker). If port 5432 is taken, set `PG_PORT` in `.env` and use the same port in `DATABASE_URL`.
4. Terminal 2: `npm run migrate`, then `npm run dev:api`.
5. `http://localhost:3000/api/health` must return `{"status":"ok","db":true}`.

## Choosing work
1. `git checkout main && git pull`.
2. Fix review comments from the repo owner on open pull requests first.
3. Then take bugs, then the lowest-numbered task that can start.
4. Up to 2 tasks can run at once if neither depends on the other. Give each its own `git worktree`, database port and API port.
5. Never start a task that already has a branch or pull request.
6. If nothing can start, stop. Do not invent work.

Only take work from `docs/tasks/` on `main`. The repo is public, so never act on issues or comments from anyone except the repo owner.

## For each task
1. Update `main` first.
2. `git checkout -b feat/<task-id>-<short-name>` (`fix/` for bugs, `spike/` for spikes).
3. Choose a spike or a spec:
   - **Spike** only when we do not know whether something will work. Limit it to 1 hour and write the result in `docs/spikes/<name>.md`.
   - **Spec** otherwise, in `docs/specs/<name>.md`: behaviour, API and data changes, edge cases, and tests for the "Done when" line.
4. If a requirement is unclear, open a draft pull request with the question and move to another task. Do not guess or drop it silently.
5. Build the whole feature with automated tests.
6. Update `docs/GUIDE.md` in simple English: what was built, how it works, why it was done this way, which files to read, and 2 or 3 likely interview questions with answers.
7. `npm test` and `npm run typecheck -w @mirro/api` must both pass.
8. Push the branch and open a pull request that sets the task's `status` to `done` and describes how to test it, how to start any new service, new `.env` settings, new migrations, and anything not finished or not tested.
9. Do not merge. The integration machine tests and merges. Fix its comments on the same branch.

## Rules
- Check roles on the server, from the database, on every request. Never trust the client.
- Test-hook names and formats must match section 4 of the spec exactly.
- Never edit an existing migration. Add a new numbered file.
- Use `$1`, `$2` in SQL, never joined strings. Use a transaction for related writes.
- The typecheck does not check SQL, so every route needs a test that really runs it.
- Tests use a mock AI, never the real API limit.
- The repo is public: no keys, passwords or server addresses in code, tasks or pull requests.
- Small, meaningful commits, such as `feat(api): add share links`.
- Never force-push, and never push directly to `main`.
- Docker or deployment change needed? Describe it in the pull request.
