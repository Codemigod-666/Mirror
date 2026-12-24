# Spec: shared boards and staying logged in (task 16)

## Problem
1. The home page lists only workspaces. A person who joined a board by link is not a workspace member, so after closing the tab they cannot find the board again.
2. If `/api/me` fails for any reason, the app deletes the login token, so a short API restart logs everyone out.

## API
`GET /api/boards/shared` (login needed) returns the boards the caller has a `board_members` row for, in workspaces where they are not a member:

```json
{ "boards": [{ "id": "…", "title": "Roadmap", "role": "viewer", "workspaceName": "Design team" }] }
```

- Newest board first. No data or migration changes.
- Boards reached through a workspace are left out; they already appear under that workspace. If the person is later added to the workspace, the board moves there.
- No token: 401.

## Web
- Home page side bar: a "Shared with me" list (title, workspace name, role), with loading, empty and error states. Each title opens `/b/:id`.
- `/api/me` on start: a 401 still logs out. Any other failure (network error, 5xx) keeps the token and shows "Could not load your account" with a Retry button. A reload tries again.

## Development ports
`vite.config.ts` and `playwright.config.ts` read `API_PORT`, `SYNC_PORT` and `WEB_PORT` from the root `.env` (defaults 3000, 4000, 5173), so two checkouts can run their own servers side by side. Vite uses `strictPort`, so it fails instead of moving to another port that Playwright would not find.

## Tests
- API (`api.test.ts`, "shared boards"): empty list, board appears after joining by link with role and workspace name, the owner does not see it, it disappears once the person becomes a workspace member, 401 without a token.
- Browser (`tests/shared.spec.ts`): join by link, go home, open the board from "Shared with me". A 503 from `/api/me` plus reload keeps the token and shows Retry; after the API is back a reload shows the home page; a 401 still logs out.
