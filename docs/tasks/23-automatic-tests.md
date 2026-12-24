---
id: 23
title: Run the tests automatically on GitHub
type: feature
status: ready
depends_on: [14, 15, 16]
target: 24 Dec, night
spec: D4
---

# 23 Run the tests automatically on GitHub

A GitHub Actions workflow for every pull request and every push to `main`: install, typecheck all apps, run the migrations on a fresh Postgres 16, and run the API and sync tests. Run independent parts in parallel. No secrets are needed; tests use the mock AI.

## Done when
- The workflow passes on this pull request, and fails when a test is broken on purpose.
