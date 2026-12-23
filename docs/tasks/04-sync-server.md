---
id: 04
title: Sync server and object test hooks
type: feature
status: ready
depends_on: [01]
target: 24 Dec, night
spec: M3, M4.1, section 4
---

# 04 Sync server and object test hooks

The most valuable part of the project. Write the short spec first.
- A sync server in `apps/sync` with one shared document per board, using Yjs.
- Connections need a valid token. The role comes from the database. Edits from viewers and commenters are refused by the server.
- A role change or removal takes effect on boards that are already open.
- Live cursors and names.
- `GET`, `POST` and `PATCH` for `/api/boards/{board_id}/objects` work on the same document as the browsers, and are reachable on the same public address as the rest of `/api`.
- Edits are saved so a restart loses nothing. History and compaction come in task 07.
- Reject bad input: unknown types, non-number positions, very large text.

## Done when
- An automated test runs 10+ clients and many API calls at once. Every client and the API end with the same objects and none are missing.
- Tests prove that viewers and commenters cannot edit through the connection or the API.
- Killing and restarting the server keeps every edit that was confirmed.
