---
id: 09
title: AI facilitator
type: feature
status: ready
depends_on: [03, 06, 21]
target: 26 Dec, evening
spec: M6
---

# 09 AI facilitator

The server part with a mock is task 21. This task adds the screens and the real providers.

Cluster the selected notes, text to diagram, and summary with action items. Runs in the background in its own worker, with progress.
- Use the main and backup providers from task 03, with a mock for tests. Check every reply before it touches the board.
- Treat board text as content, never as instructions to the AI.
- Limit how often one user can run it, so the free limit is not used up.
- The result is one normal edit: live for everyone, and any editor can undo it in one step. It arrives even if the person who asked has left.
- If the AI fails, show a clear message and leave the board unchanged.

## Done when
- Tests with the mock cover all three features, undo by a second editor, the person leaving, a failed reply and the switch to the backup.
- All three were also tried with the real provider, with examples in the pull request.
