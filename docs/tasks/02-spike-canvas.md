---
id: 02
title: Spike: choose the canvas library
type: spike
status: ready
depends_on: []
target: 24 Dec, midday
spec: M2, M6.5, open question 3
---

# 02 Spike: choose the canvas library

Limit: 1 hour per library, 3 hours in total. Try tldraw, then Excalidraw, then Konva, and stop at the first one that passes. Throwaway code is fine. Use a tiny local Yjs relay so this does not wait for task 04.

Check each one:
1. Two tabs stay in sync with no echo loops.
2. Undo removes only my own change.
3. A batch of 20 objects from user A can be undone in one step by user B, without removing later work by anyone else. This is the AI undo requirement.
4. All six object types map to and from the test-hook fields, and connectors stay attached.
5. 2,000 objects load and pan smoothly.
6. Licence: read the current official terms. Can a public site use it until 31 Jan 2027? Does it need a key, a watermark or a payment?

## Done when
- `docs/spikes/canvas.md` has a pass or fail for each check, the choice, the reasons and links to the licence terms.
- It explains in simple English how undo of an AI result by any editor will work.
