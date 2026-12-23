---
id: 05
title: App screens
type: feature
status: ready
depends_on: [01]
target: 24 Dec, night
spec: M1
---

# 05 App screens

A web app in `apps/web` (React, Vite): sign up, log in, log out, workspace list, board list, members, share dialog, joining by link, and an empty board page ready for the canvas.
- Joining by link while logged out goes to log in and then returns to the board.
- Clear loading, empty and error states. Works on a laptop screen and is usable on a phone.
- Hide actions the user's role does not allow. The server still enforces them.

## Done when
- A browser test signs up two users. One creates a board and shares it, and the other joins with the right role.
