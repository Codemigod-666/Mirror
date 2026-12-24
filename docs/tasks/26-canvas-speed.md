---
id: 26
title: Make the canvas fast with 2,000 objects
type: feature
status: ready
depends_on: [02]
target: 25 Dec, evening
spec: M4.5, G2
---

# 26 Make the canvas fast with 2,000 objects

Measured on 24 Dec on a normal laptop, in a visible Edge window with a graphics chip and a local server:

| | Now | Goal |
|---|---|---|
| First view | 2.0 to 2.3 s | under 1.5 s, because the real network adds time |
| All 2,000 objects | 4.4 to 4.9 s | under 2 s |
| Pan at zoom 1 | 57 fps | 50 or more |
| Pan at zoom 0.25 and 0.1 | 12 and 10 fps | 30 or more |

Work on the bridge from the task 02 branch, beside task 06. Ideas to measure, best first:
1. **Own shape classes for the six types**, sized only by the stored `w` and `h`, so no text is measured on load.
2. **Draw less when zoomed out:** plain boxes without text, shadows or rich text below about zoom 0.4.
3. Load the canvas code while the user is still on the board list, and load it only there and on the board page.
4. Avoid extra work per object while filling the store: one large change without history or side effects.

Always measure with a visible browser window on a machine that is not busy. State the machine and the method with every number.

## Done when
- The goals are met, or the pull request shows what was tried and what still takes the time.
- All the task 02 checks still pass.
