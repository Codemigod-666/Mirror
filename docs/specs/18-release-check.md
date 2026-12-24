# Spec: one command that checks a running site (task 18)

## Command
`npm run check:live -- <address> [--insecure]`, for example `npm run check:live -- https://203-0-113-10.sslip.io`.

- `<address>` is the site's public address (`http` or `https`). Only its origin is used. All calls go to that one address, the way a browser or a grader sees the site.
- The site must have the test hooks on (`EVAL_MODE=1`), because the check creates its own board and users with `POST /api/eval/session`.
- `--insecure` accepts a certificate the machine does not trust, such as Caddy's local certificate for `https://localhost`. It is off by default. Without it, a certificate error fails the check with a hint to use the option.
- No `.env`, database or keys are needed. Nothing secret is printed: no tokens, no request bodies.
- Wrong or missing address, or an unknown option: usage text and exit code 2.

## Output
One line per check, `ok   <name>: <detail> (<ms> ms)` or `FAIL <name>: <reason> (<ms> ms)`, then a last line starting with `PASS` or `FAIL`. Exit code 0 for `PASS`, 1 for `FAIL`. The whole run stops 50 seconds after the process started (Node start-up included): a check still running then fails with `out of time` and the rest are `skipped`, so with npm's own start-up it finishes in under 60 seconds.

## Checks (in order)
| Check | Passes when |
|---|---|
| web page | `GET /` is 200 HTML with the app's `id="root"` |
| api health | `GET /api/health` is 200 `{"status":"ok","db":true}` |
| sync health | `GET /sync/health` is 200 `{"status":"ok"}` |
| eval session | `POST /api/eval/session` is 200 with a UUID `board_id` and four tokens. A 404 means the test hooks are off |
| roles on object hooks | No or bad token: 401. Every role can `GET`. Owner and editor `POST` (201) and `PATCH` (200); commenter and viewer get 403 for both. Missing object 404, bad type 400. Afterwards the refused writes changed nothing and the allowed `PATCH` is saved |
| 12 live clients + 300 API calls | 12 live clients (owner and editor, each with its own ticket) each add 10 objects while 150 `POST` + 150 `PATCH` calls run, 20 at a time. Within 20 s every client and `GET` show all 270 objects with their latest text |
| viewer live edit refused | A viewer and a commenter connect live, create an object and change an existing one. Each then waits for the server's answer to a sync request on its own connection (the server handles a connection's messages in order, so their edits were handled). After a later editor edit is saved, none of their edits are in `GET` or in the editor's client, and the viewer still receives edits |
| 200 dropped connections | A live client stays connected throughout. 200 live connections with fresh tickets are dropped at four points (while the upgrade is pending, just after opening, after the first message, after sending half a message). Then `/sync/health` is ok, the client that stayed was never cut off (so the sync server did not crash and restart), and a new live client's edit is saved |

If the eval check fails, the checks that need its board fail with `no eval session`.

## Adding checks (later tasks)
Add an entry `{ name, run(site) }` to the `checks` list in `apps/sync/src/check-live.ts`. `run` throws (or uses `expect`) to fail and may return a short detail. `site` gives `call`, `objects`, `connect(role)`, `token(role)` and the eval `session`.

## Files
- `apps/sync/src/check-live.ts`: the command. It lives in the sync app to reuse its `yjs`, `y-websocket` and `ws` packages and the ticket helper `withTickets`.
- `package.json`: the `check:live` script.

## Tests (`apps/sync/src/check-live.e2e.ts`)
It runs after the other sync test files (second step of the sync `test` script), because its load would slow down their timing-sensitive tests. It starts a site in the test process: the real sync server plus a small stand-in for the web page, the API health address and the eval hook.
- A correct site: the real command, in its own process, prints 8 `ok` lines and `PASS`, exits 0, in under 60 seconds.
- Broken on purpose: `/sync/health` returns 503, so `sync health` fails and the run is `FAIL`.
- Broken on purpose: the eval hook gives the "viewer" the editor role, so both the role check and the live viewer check fail.
- Broken on purpose: every live connection to the board is closed during the drops, like a sync server that crashed and was restarted at once, so `200 dropped connections` fails.
- No site running: the real command fails every check with a reason and exits 1.
- A wrong address, two addresses or an unknown option are refused (usage text, exit code 2).
