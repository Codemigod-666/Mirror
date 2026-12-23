---
id: 13
title: Manage who has access to a board
type: feature
status: ready
depends_on: [01]
target: 25 Dec, midday
spec: M1.4, M1.5, M5.2
---

# 13 Manage who has access to a board

People who join by link are not workspace members, so today nobody can see, change or remove them, and a link cannot be switched off.

- List everyone who can open a board, with their role. Comments need this list for mentions.
- The board owner can change or remove a person's role on the board. A board always keeps someone with the owner role.
- The board owner can list and delete share links. A deleted link stops working at once.
- Add these to the share dialog from task 05, or in task 05 itself if it is still open.

## Done when
- Tests show that a removed guest and a deleted link both lose access straight away, and that only the owner can do this.
