// The tldraw canvas for one open board. Loaded lazily, because tldraw is a large bundle that only the
// board page needs.
import { useEffect, useMemo, useRef } from 'react';
import {
  ArrowToolbarItem,
  DefaultToolbar,
  Editor,
  EllipseToolbarItem,
  EraserToolbarItem,
  FrameToolbarItem,
  HandToolbarItem,
  NoteToolbarItem,
  RectangleToolbarItem,
  SelectToolbarItem,
  TLComponents,
  TextToolbarItem,
  Tldraw,
} from 'tldraw';
import 'tldraw/tldraw.css';
import { SyncedBoard } from './board';
import { TldrawBinding, bindTldraw, canvasOverrides } from './tldraw-bridge';

// only the tools whose shapes map to the six board object types; no page menu, because the board has
// one page (tldraw-bridge.ts keeps everything on it)
const components: TLComponents = {
  PageMenu: null,
  Toolbar: (props) => (
    <DefaultToolbar {...props}>
      <SelectToolbarItem />
      <HandToolbarItem />
      <NoteToolbarItem />
      <RectangleToolbarItem />
      <EllipseToolbarItem />
      <TextToolbarItem />
      <ArrowToolbarItem />
      <FrameToolbarItem />
      <EraserToolbarItem />
    </DefaultToolbar>
  ),
};

const mark = (name: string) => performance.mark(`mirro:${name}`);

export default function CanvasView({ board, readOnly }: { board: SyncedBoard; readOnly: boolean }) {
  const overrides = useMemo(() => canvasOverrides(board), [board]);
  const binding = useRef<TldrawBinding | null>(null);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  useEffect(() => {
    binding.current?.setReadOnly(readOnly);
  }, [readOnly]);
  useEffect(() => () => binding.current?.dispose(), []);

  const onMount = (editor: Editor) => {
    mark('canvas-mounted');
    // read-only until the board is copied in, so nobody edits a half-loaded board
    editor.updateInstanceState({ isReadonly: true });
    let live = true;
    void board.whenSynced().then(() => {
      if (!live) return;
      mark('synced');
      const b = bindTldraw(editor, board, { readOnly: readOnlyRef.current });
      binding.current = b;
      void b.firstChunk.then(() => requestAnimationFrame(() => requestAnimationFrame(() => mark('first-view'))));
      void b.loaded.then(() => {
        mark('loaded');
        // keyboard shortcuts (Space to pan, Delete, tools) only work while the canvas has focus;
        // take it unless the user is already typing somewhere else on the page
        const el = document.activeElement as HTMLElement | null;
        const typing = !!el && el !== document.body && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
        // editor.focus() does nothing when tldraw already counts itself focused (autoFocus), even
        // though the DOM focus is still on <body>; so focus the container element as well
        if (live && !typing) {
          editor.focus();
          editor.getContainer().focus();
        }
      });
      if (import.meta.env.DEV) (window as unknown as { __mirroCanvas: unknown }).__mirroCanvas = { editor, board, binding: b };
    });
    return () => {
      live = false;
      binding.current?.dispose();
      binding.current = null;
    };
  };

  return (
    <Tldraw
      licenseKey={import.meta.env.VITE_TLDRAW_LICENSE_KEY || undefined}
      overrides={overrides}
      components={components}
      options={{ maxPages: 1 }}
      onMount={onMount}
    />
  );
}
