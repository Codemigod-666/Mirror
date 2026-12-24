// Task 26: draw less when zoomed out. Below the zoom level FAR_ZOOM the container gets the class
// "mirro-far", and speed.css then draws the light shapes as plain boxes without text or shadows.
// One class switch instead of re-rendering 2,000 shapes; it uses tldraw's "efficient" zoom, which
// does not change while the camera is still moving on big boards.
import { Editor, react } from 'tldraw';

export const FAR_ZOOM = 0.4;

export function drawLessWhenFar(editor: Editor, threshold = FAR_ZOOM): () => void {
  const el = editor.getContainer();
  const stop = react('mirro far view', () => {
    el.classList.toggle('mirro-far', editor.getEfficientZoomLevel() < threshold);
  });
  return () => {
    stop();
    el.classList.remove('mirro-far');
  };
}
