/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_TLDRAW_LICENSE_KEY?: string;
  // 'tldraw' turns the light canvas shapes off (canvas/speed/options.ts)
  readonly VITE_CANVAS_SHAPES?: string;
  // '1' keeps window.__mirroCanvas in a production build, for the speed tests
  readonly VITE_CANVAS_HOOK?: string;
}
