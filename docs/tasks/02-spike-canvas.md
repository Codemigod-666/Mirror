---
id: 02
title: "Spike: prove tldraw works with our sync"
type: spike
status: ready
depends_on: []
target: 24 Dec, afternoon
spec: M2, M6.5, open question 3
---

# 02 Spike: prove tldraw works with our sync

**Decision (24 Dec): we use tldraw.** This spike proves it works with our data. It does not compare libraries. **Limit: 2 hours.** If a check marked "must" fails and cannot be fixed in that time, switch to Konva and say so at once.

Use the document layout in `docs/specs/04-sync-server.md` and the real sync server on `main`. Write the bridge cleanly, because task 06 continues from it.

| # | Check | |
|---|---|---|
| 1 | Two tabs stay in sync with no echo loops | must |
| 2 | Undo removes only my own change | must |
| 3 | 20 objects added in one step by user A can be undone in one step by user B, and later work by others stays | must |
| 4 | All six object types map to and from the test-hook fields, and connectors stay attached | must |
| 5 | 2,000 objects load and pan smoothly | must |
| 6 | Read-only mode works for viewers and commenters | must |
| 7 | Licence: read the current official terms. Is a public hackathon site allowed until 31 Jan 2027 with the free trial or hobby key? How is the key set, and is a watermark shown? | report |

The owner is requesting the key. Development does not need one, so do not wait for it.

## Done when
- `docs/spikes/canvas.md` has the result of every check, how each was tested, and a clear "go with tldraw" or "switch to Konva".
- It explains in simple English how any editor can undo an AI result.
