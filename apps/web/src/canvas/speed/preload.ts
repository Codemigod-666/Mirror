// Loads the canvas code (tldraw is more than 500 kB) once, and early. The board list calls
// `loadCanvas.whenIdle()`, so the code is downloaded and run while the user is still choosing a board;
// the board page then calls `loadCanvas()` and gets the same promise. Other pages never load it.
export function preloadable<T>(load: () => Promise<T>) {
  let p: Promise<T> | null = null;
  const get = () => (p ??= load().catch((e) => {
    p = null;
    throw e;
  }));
  return Object.assign(get, {
    // after the current page has painted and the browser is idle, so the list itself is not slowed down
    whenIdle() {
      const go = () => void get().catch(() => {});
      if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 2000 });
      else setTimeout(go, 200);
    },
  });
}

export const loadCanvas = preloadable(() => import('../CanvasView'));
