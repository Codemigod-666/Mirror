---
id: 16
title: Find shared boards again, and stay logged in during an outage
type: bug
status: ready
depends_on: [05]
target: 25 Dec, midday
spec: M1.2, M1.3, M1.5
---

# 16 Find shared boards again, and stay logged in during an outage

**Found while testing pull request 4.**

1. The home page lists only workspaces. Someone who joined by link is not a workspace member, so after closing the tab they cannot find the board. Add a "Shared with me" list.
2. If `/api/me` fails for any reason, the app deletes the login token. A short server restart therefore logs people out. Delete it only on a 401. For other errors, keep it and offer a retry.

## Done when
- A browser test joins by link, goes to the home page and opens the board from "Shared with me".
- A browser test shows that a failed `/api/me` (not 401) followed by a reload keeps the user logged in.
