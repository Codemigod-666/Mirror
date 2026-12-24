# Spec: run the tests automatically on GitHub (task 23)

## Behaviour
`.github/workflows/ci.yml` runs on every pull request and every push to `main`. It needs no secrets; the tests use the mock AI and the values in `.env.example`.

Five jobs run in parallel on `ubuntu-latest` with Node 24 (the same as the `Dockerfile`):

| Job | Steps |
|---|---|
| `typecheck (api)`, `typecheck (sync)`, `typecheck (web)` | `npm ci`, `npm run typecheck -w @mirro/<app>` |
| `test (api)`, `test (sync)` | `npm ci`, copy `.env.example` to `.env`, `npm run migrate` twice on a fresh `postgres:16` service, `npm test -w @mirro/<app>` |

- Each test job has its own Postgres 16 container, so the two suites never share data. The service uses user, password and database `mirro`, which match `DATABASE_URL` in `.env.example`.
- The second migrate must do nothing; it catches a migration that is not recorded or not safe to run again.
- `fail-fast: false`, so one failing app does not hide the result of the others. A newer push to the same branch cancels the older run.
- The workflow token is read-only (`permissions: contents: read`).

## Related change
The `test` scripts of `apps/api` and `apps/sync` now quote the glob: `"src/**/*.test.ts"`. Without quotes, the Linux shell reads `**` as `*`, so once any test file lived in a sub-folder, the top-level test files would silently stop running in CI. Quoted, Node expands the glob itself, the same on Windows and Linux.

## Edge cases
- Browser tests (`apps/web`, Playwright) are not run here; they need a running API, sync server and browsers. The web app is still typechecked.
- No cache of `node_modules`; `setup-node` caches the npm download folder keyed on `package-lock.json`.

## Tests (for "Done when")
- Run locally: actionlint 1.7.12 reports no problems; every job step passes on a new empty database under Node 22 and Node 24.
- A test file that fails on purpose makes `npm test -w @mirro/api` exit with 1, so the job fails.
- The real check is the first run on the pull request on GitHub.
