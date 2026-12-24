# Spec: app screens (task 05)

## Goal
A web app (`apps/web`, React + Vite) for everything in M1 that a person does: accounts, workspaces, boards, members and sharing. The canvas comes in task 06; the board page is an empty frame for it.

## Screens
- `/login`, `/signup`: forms with clear errors. They read `?next=` and return the person there after logging in. Only paths inside the site are accepted as `next`.
- `/` and `/w/:id`: workspace list (side), create workspace, boards of the chosen workspace (title, role, Share for owners), create board (owners and editors only), members (everyone sees them; owners can invite by email, change roles, remove).
- `/b/:id`: board page with title, role badge, Share button (board owners only) and an empty canvas area.
- `/join/:token`: needs login. Logged-out visitors go to `/login?next=/join/<token>` and come back. Joins the board and opens it. Invalid or expired links show a message.
- Share dialog: choose editor, commenter or viewer, create the link, copy it.

## Rules
- Actions the role does not allow are hidden. The server still checks every call, so hidden buttons are only for comfort.
- Every list has loading, empty and error states. Errors show the server's message in simple words.
- A 401 on a protected call (expired login) logs the person out.
- Layout works on a laptop and collapses to one column on a phone.
- The token is kept in `localStorage` (`mirro_token`).

## Development
- `npm run dev -w @mirro/web` serves the app on `127.0.0.1:5173` and proxies `/api` to the API (3000), `/api/boards/*/objects*` and `/sync` to the sync server (4000), the same split as production. The ports come from `WEB_PORT`, `API_PORT` and `SYNC_PORT` in the root `.env` (task 16).
- Browser tests: `npm test -w @mirro/web` (Playwright with Microsoft Edge; starts the API and web servers if they are not running).

## Not in this task
Board rename and delete, access list for guests and link management (task 13), the canvas (06).
