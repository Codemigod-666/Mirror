# Spec: README, architecture and submission text (task 11)

## Goal
The documents the submission form needs (spec D1, D2, D6), describing only what works on `main`.

## Files
- `README.md`: what Mirro is, what works today, what is not built yet (with task numbers), how to run it locally without Docker, every `.env` setting, how to run the tests, how to start the live setup.
- `ARCHITECTURE.md`: a diagram of the parts, roles, how conflicts are resolved, how updates and snapshots are stored, how AI edits stay undoable for everyone, and known limits. Every section is marked **Built** or **Planned**. Planned sections quote `docs/DECISIONS.md` and are not described as working.
- `docs/submission.md`: the 3-line text, at most 600 characters, with its current length.

## Rules
- A claim goes in only if the code on `main` does it, checked by reading the code or by running it.
- Each file carries a dated status line. It is updated after every merged task that changes what works.

## Checks for "Done when"
- From a clean checkout, follow the README: `npm ci`, `.env`, `npm run migrate`, start the API, the sync server and the web app, the two health addresses, the test-hook `curl` calls, `npm test`, the typechecks and the browser tests.
- Read every claim against the code (routes, sync server, migrations, Caddyfile, Compose file).
- Count the submission text (at most 600 characters).

## Not in this task
No code changes. Updates after later merges are follow-up work on this task.
