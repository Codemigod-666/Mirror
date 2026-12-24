---
id: 20
title: Comments and notifications, server part
type: feature
status: ready
depends_on: [13]
target: 24 Dec, night
spec: M5
---

# 20 Comments and notifications, server part

Server and tests only. The screens come in task 08. See decision 9.

- Comments on an object, replies, and mentions of people who can open the board.
- Notifications: list, unread count, mark as read. Only the mentioned person sees theirs.
- New comments reach people who have the board open without a refresh.
- Commenters and above can write. Viewers can read. People can delete their own comments.

## Done when
- Tests cover every role, a mention of someone without access, a person who loses access after being mentioned, and live delivery.
