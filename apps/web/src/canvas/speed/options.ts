// Which speed pieces the canvas uses. One place, so the default is easy to switch.
// - lightShapes: stickies, rects, ellipses and text are drawn by the light 'mirro' shape (mirro-shape.tsx)
//   instead of tldraw's note, geo and text shapes, which measure their label in the DOM.
// - farView: below zoom 0.4 the light shapes drop their full label and shadow (far-view.ts);
//   farLabels 'titles' shows a one-line title instead, 'none' shows plain boxes.
// - loadChunk: objects copied into tldraw per frame while the board loads.
// Default: light shapes, far view with titles, chunks of 600. Switch the shapes off for the whole build
// with VITE_CANVAS_SHAPES=tldraw, or for one page load with ?canvas=tldraw, ?far=0 (far view off),
// ?far=hide (no titles when zoomed out) or ?chunk=N, to compare.
import type { FarLabels } from './far-view';

export type CanvasSpeedOptions = { lightShapes: boolean; farView: boolean; farLabels: FarLabels; loadChunk?: number };

export const LIGHT_LOAD_CHUNK = 600;

export function canvasSpeedOptions(search = window.location.search, buildDefault = import.meta.env.VITE_CANVAS_SHAPES): CanvasSpeedOptions {
  const q = new URLSearchParams(search);
  const lightShapes = (q.get('canvas') ?? buildDefault ?? 'mirro') !== 'tldraw';
  const far = q.get('far');
  const chunk = Number(q.get('chunk'));
  return {
    lightShapes,
    farView: lightShapes && far !== '0',
    farLabels: far === 'hide' ? 'none' : 'titles',
    // light shapes measure nothing, so bigger chunks are fine (tldraw's own shapes keep the bridge's 200)
    loadChunk: chunk > 0 ? chunk : lightShapes ? LIGHT_LOAD_CHUNK : undefined,
  };
}
