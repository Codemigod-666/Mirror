# Submission text

"What you built, in 3 lines". At most 600 characters (spec D6). Paste only the text inside the box.

> **Draft, 24 Dec.** It describes only what is merged on `main` today. Rewrite it after the canvas, history, comments and AI are merged, and count the characters again. Current length: 472 characters.

```
Mirro is a realtime collaborative whiteboard: one Yjs CRDT document per board, synced over WebSockets and saved to Postgres, so edits merge without conflicts and survive restarts.
Accounts, workspaces, owner/editor/commenter/viewer roles and share links are checked on the server from the database on every request and every open connection.
Fastify + TypeScript services, a React app, Docker Compose with Caddy HTTPS, and tests for roles, 12 editors at once and restarts.
```
