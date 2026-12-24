---
id: 21
title: AI jobs, server part with the mock AI
type: feature
status: ready
depends_on: [15]
target: 25 Dec, midday
spec: M6
---

# 21 AI jobs, server part with the mock AI

Server and tests only, with a mock AI. Real providers come in task 09. See decisions 4, 5, 6, 7 and 10.

- An `apps/ai-worker` service that takes jobs from Postgres, reports progress, retries safely, and picks up a job again after a restart without applying it twice.
- One provider interface, with a mock. Every reply is checked before it touches the board.
- Cluster, diagram and summary results applied as one edit, with automatic layout from a library.
- The run record and "Undo AI result" for any editor.

## Done when
- Tests cover all three features, undo by a second editor, an object edited by a person before the undo, a failed reply, a worker restart in the middle of a job, and both limits.
