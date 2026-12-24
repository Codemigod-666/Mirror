// Draw less when zoomed out. Below the zoom level FAR_ZOOM the container gets the class "mirro-far",
// and speed.css then draws the light shapes without their full label and without shadows. Instead
// of the label, each shape shows a one-line title (its first line of text) that stays readable on
// screen down to TITLE_ZOOM; with labels 'none' (?far=hide) the shapes are plain boxes.
// One class switch instead of re-rendering 2,000 shapes; it uses tldraw's "efficient" zoom, which
// does not change while the camera is still moving on big boards.
import { Editor, react } from 'tldraw';

export const FAR_ZOOM = 0.4;
// below this zoom ("mirro-tiny") the titles go too: 2,000 of them cost about 10 fps less than 30 at
// zoom 0.1, and frame headings (drawn by tldraw at a fixed screen size) still name the areas
export const TITLE_ZOOM = 0.15;
export type FarLabels = 'titles' | 'none';

export function drawLessWhenFar(editor: Editor, opts: { threshold?: number; labels?: FarLabels } = {}): () => void {
  const el = editor.getContainer();
  const threshold = opts.threshold ?? FAR_ZOOM;
  el.classList.toggle('mirro-far-titles', (opts.labels ?? 'titles') === 'titles');
  const stop = react('mirro far view', () => {
    const zoom = editor.getEfficientZoomLevel();
    el.classList.toggle('mirro-far', zoom < threshold);
    el.classList.toggle('mirro-tiny', zoom < TITLE_ZOOM);
  });
  return () => {
    stop();
    el.classList.remove('mirro-far', 'mirro-far-titles', 'mirro-tiny');
  };
}

// the title shown when zoomed out: the first non-empty line, cut short
export const farTitle = (text: string) => (text.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, 80);
