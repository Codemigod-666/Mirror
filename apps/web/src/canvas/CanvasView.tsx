// The tldraw canvas for one open board. Loaded lazily, because tldraw is a large bundle that only the
// board page needs.
import { ownShapeUtils } from './geo-shape';
import { StylePanel } from './StylePanel';
import { useEffect, useMemo, useRef } from 'react';
import {
  ArrowToolbarItem,
  Box,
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
  getIndicesAbove,
  react,
  type TLShapeId,
} from 'tldraw';
import 'tldraw/tldraw.css';
import { SyncedBoard } from './board';
import type { CanvasHandle, CanvasPins } from './handle';
import { CommentPins, PinsContext } from './CommentPins';
import { TldrawBinding, bindTldraw, canvasOverrides } from './tldraw-bridge';
import { framesCarryShapes } from './frames';
import { watchGestures } from './gestures';
import { templateFor } from './templates';
import { TypingLabels } from './typing';
import { growWithText } from './speed/grow';
import { sharePresence } from './presence';
import { drawLessWhenFar } from './speed/far-view';
import { fastMapping } from './speed/fast-mapping';
import { mirroShapeUtils } from './speed/mirro-shape';
import { canvasSpeedOptions } from './speed/options';
import './speed/speed.css';

// only the tools whose shapes map to the six board object types; no page menu, because the board has
// one page (tldraw-bridge.ts keeps everything on it)
const components: TLComponents = {
  PageMenu: null,
  StylePanel,
  InFrontOfTheCanvas: () => (
    <>
      <CommentPins />
      <TypingLabels />
    </>
  ),
  RichTextToolbar: null, // only plain text is stored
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
// window.__mirroCanvas is for tests: always in development, and in a build made with VITE_CANVAS_HOOK=1 (speed tests)
const HOOK = import.meta.env.DEV || import.meta.env.VITE_CANVAS_HOOK === '1';

type Props = {
  board: SyncedBoard;
  readOnly: boolean;
  pins?: CanvasPins;
  onReady?: (handle: CanvasHandle | null) => void;
  onSelect?: (objectIds: string[]) => void;
  onNotice?: (text: string) => void;
};

// a board whose objects are all somewhere else opens on them instead of on an empty view
function lookAtContent(editor: Editor, board: SyncedBoard) {
  const boxes = board.all().map((o) => new Box(Math.min(o.x, o.x + o.w), Math.min(o.y, o.y + o.h), Math.abs(o.w), Math.abs(o.h)));
  const view = editor.getViewportPageBounds();
  if (boxes.length && !boxes.some((b) => view.collides(b))) editor.zoomToBounds(Box.Common(boxes), { targetZoom: 1, inset: 64 });
}

const lightShapeUtils = [...mirroShapeUtils, ...ownShapeUtils];

export default function CanvasView({ board, readOnly, pins, onReady, onSelect, onNotice }: Props) {
  const overrides = useMemo(() => canvasOverrides(board), [board]);
  // read when the canvas opens (not when its code is preloaded on another page)
  const speed = useMemo(() => canvasSpeedOptions(), []);
  const binding = useRef<TldrawBinding | null>(null);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const callbacks = useRef({ onReady, onSelect, onNotice });
  callbacks.current = { onReady, onSelect, onNotice };

  useEffect(() => {
    binding.current?.setReadOnly(readOnly);
  }, [readOnly]);
  useEffect(() => () => binding.current?.dispose(), []);

  const onMount = (editor: Editor) => {
    mark('canvas-mounted');
    // read-only until the board is copied in, so nobody edits a half-loaded board
    editor.updateInstanceState({ isReadonly: true });
    const stopFar = speed.farView ? drawLessWhenFar(editor, { labels: speed.farLabels }) : () => {};
    const stopPresence = sharePresence(editor, board);
    const stopGestures = watchGestures(editor, board, (text) => callbacks.current.onNotice?.(text));
    const stopFrames = framesCarryShapes(editor);
    const stopGrow = growWithText(editor);
    let live = true;
    // tldraw stops the browser from moving the focus on a click, so after typing in a panel beside the
    // canvas the keys would still go there; a click on the canvas takes them back
    const container = editor.getContainer();
    const takeFocus = () => {
      if (container.contains(document.activeElement)) return;
      editor.focus();
      container.focus();
    };
    container.addEventListener('pointerdown', takeFocus, true);
    const stopSelection = react('selected objects', () => callbacks.current.onSelect?.(editor.getSelectedShapeIds().map((id) => id.slice(6))));
    void board.whenSynced().then(() => {
      if (!live) return;
      mark('synced');
      lookAtContent(editor, board);
      const b = bindTldraw(editor, board, { readOnly: readOnlyRef.current, mapping: speed.lightShapes ? fastMapping : undefined, loadChunk: speed.loadChunk });
      binding.current = b;
      callbacks.current.onReady?.({
        async show(objectId) {
          await b.loaded;
          const id = `shape:${objectId}` as TLShapeId;
          const bounds = live ? editor.getShapePageBounds(id) : undefined;
          if (!bounds) return false;
          editor.setCurrentTool('select');
          editor.select(id);
          if (!editor.getViewportPageBounds().contains(bounds)) editor.centerOnPoint(bounds.center, { animation: { duration: 200 } });
          return true;
        },
        clearSelection: () => editor.selectNone(),
        addTemplate(name) {
          if (!live || readOnlyRef.current) return false;
          const objects = templateFor(name, board.all());
          // the place in the pile is stored, so everybody sees notes above their frame
          const places = getIndicesAbove(editor.getHighestIndexForParent(editor.getCurrentPageId()), objects.length);
          board.add(objects.map((o, i) => ({ ...o, z: places[i] })));
          editor.setCurrentTool('select');
          const boxes = objects.map((o) => new Box(o.x, o.y, o.w, o.h));
          editor.zoomToBounds(Box.Common(boxes), { targetZoom: 1, inset: 64 });
          return true;
        },
        async exportAs(format) {
          await b.loaded;
          return (await import('./export')).exportBoard(editor, format);
        },
      });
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
      if (HOOK) (window as unknown as { __mirroCanvas: unknown }).__mirroCanvas = { editor, board, binding: b };
    });
    return () => {
      live = false;
      stopFar();
      stopPresence();
      stopGestures();
      stopFrames();
      stopGrow();
      stopSelection();
      container.removeEventListener('pointerdown', takeFocus, true);
      callbacks.current.onReady?.(null);
      binding.current?.dispose();
      binding.current = null;
    };
  };

  return (
    <PinsContext.Provider value={pins ?? null}>
    <Tldraw
      licenseKey={import.meta.env.VITE_TLDRAW_LICENSE_KEY || undefined}
      overrides={overrides}
      components={components}
      shapeUtils={speed.lightShapes ? lightShapeUtils : ownShapeUtils}
      options={{ maxPages: 1 }}
      onMount={onMount}
    />
    </PinsContext.Provider>
  );
}
