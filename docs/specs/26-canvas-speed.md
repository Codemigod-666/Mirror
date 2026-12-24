# Spec: a fast canvas with 2,000 objects (task 26)

Web app only (`apps/web/src/canvas/speed/`). No server or document change. Builds on the canvas from task 06 (`apps/web/src/canvas/`).

## Goals (from the task)
| | Goal |
|---|---|
| First view | under 1.5 s |
| All 2,000 objects | under 2 s |
| Pan at zoom 1 | 50 fps or more |
| Pan at zoom 0.25 and 0.1 | 30 fps or more |

## What is built
All speed parts are new files in `apps/web/src/canvas/speed/`. Existing files only wire them in.

| Part | File | What it does |
|---|---|---|
| Light shape | `mirro-shape.tsx`, `speed.css` | One tldraw shape type, `mirro`, draws stickies, rects, ellipses and text. Its size is only the stored `w` and `h`, so nothing is measured on load. The label is tldraw's plain-text label (no rich text); double-click editing still works. Looks are plain CSS. |
| Fast mapping | `fast-mapping.ts` | Board object ↔ shape for the bridge. Sticky, rect, ellipse and text become `mirro`. Frames and connectors stay tldraw's own shapes, so connectors keep their bindings. |
| Far view | `far-view.ts`, `speed.css` | Only with light shapes. Below zoom 0.4 the canvas gets the class `mirro-far`: full labels and shadows are hidden, and each shape shows a one-line title (its first line, at least 10 px on screen). Below zoom 0.15 the class `mirro-tiny` hides the titles too, so the shapes are plain boxes. Frame headings (tldraw) stay at every zoom. One class change, no React re-render of 2,000 shapes. |
| Preload | `preload.ts` | The canvas code (tldraw, about 500 kB) starts loading when the browser is idle on the workspace page, so opening a board does not wait for it. A failed load is retried on the next try. |
| Options | `options.ts` | Reads the switches below once per canvas mount. |
| Chunk size | `options.ts` | Light shapes load 600 per frame (tldraw shapes keep 200). |

Bridge change (`tldraw-bridge.ts`): `bindTldraw(editor, board, { mapping })` takes an optional `ShapeMapping { toShape, fromShape }`; the default is the old mapping. `mirro` is a supported shape type. When the mapped type of an object changes (for example a note becomes `mirro`), the shape is replaced inside the remote-change transaction.

## Switches
| Switch | Effect |
|---|---|
| default | light shapes, far view with titles, chunk 600 |
| `?canvas=tldraw` or build variable `VITE_CANVAS_SHAPES=tldraw` | tldraw's own note, geo and text shapes (the task 06 canvas) |
| `?far=hide` | far view without titles (plain boxes below 0.4) |
| `?far=0` | no far view |
| `?chunk=N` | load N objects per frame |
| build variable `VITE_CANVAS_HOOK=1` | exposes `window.__mirroCanvas` in a production build (speed tests only) |

The query switches are read when the board page opens; after moving inside the app without a reload they fall back to the default.

## Measuring
`apps/web/tests/speed.spec.ts`, skipped unless `MIRRO_SPEED=1`. Production build, real API and sync servers, visible Edge (`--headed`), a new browser context per run. It seeds 2,000 mixed objects (stickies, rects, ellipses, text, 100 connectors, 40 frames), then opens the board directly or by clicking it in the board list (`light-list`, which uses the preload). Times are from navigation start (or the click) to the `mirro:first-view` and `mirro:loaded` marks. fps: the camera moves every frame for 3 s at zoom 1, 0.25, 0.15 and 0.1. `MIRRO_SPEED_VARIANTS`, `MIRRO_SPEED_ROUNDS` and `MIRRO_SPEED_SHOTS=1` (screenshots) choose what runs. Results: `apps/web/test-results/speed.json`.

## Limits
- User tools still create tldraw note, geo and text shapes. Other tabs show them as `mirro`. When a remote edit reaches such a shape in the creator's tab, it is swapped for a `mirro` shape (remove and create in one step).
- A `mirro` sticky can be any size (a tldraw note is always square).
- "All loaded under 2 s" is not met on the test machine. Most of the time left is tldraw starting up and the chunked load (see `docs/spikes/canvas.md`, "Task 26 results").
