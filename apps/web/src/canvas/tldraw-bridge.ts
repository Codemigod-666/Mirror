// Two-way binding between a tldraw Editor and a SyncedBoard.
// Mapping (test-hook type -> tldraw shape):
//   sticky -> note (fixed square in tldraw: size = scale * 200; the real w/h are kept in meta)
//   rect / ellipse -> geo (rectangle / ellipse)   text -> text (fixed width)   frame -> frame (name = text)
//   connector -> arrow with arrow bindings to fromId / toId, so it follows the shapes it connects
// Ids: object id "abc" <-> shape id "shape:abc".
// Remote data is never trusted: SyncedBoard only hands out cleaned objects (doc.ts), and a shape that
// tldraw still refuses is skipped on its own instead of failing the whole batch.
import {
  DefaultColorStyle,
  Editor,
  TLArrowBinding,
  TLDefaultColorStyle,
  TLShape,
  TLShapeId,
  TLShapePartial,
  TLUiOverrides,
  atom,
  createBindingId,
  getArrowInfo,
  getIndexAbove,
  getIndexBelow,
  getIndicesAbove,
  renderPlaintextFromRichText,
  toRichText,
} from 'tldraw';
import { BoardObject } from './doc';
import { SyncedBoard } from './board';
import { placeOf, styleFields, styleProps } from './styles';

const NOTE_SIZE = 200;
// tldraw shape types that map to one of the six board object types
// ('mirro' is the light shape from speed/mirro-shape.tsx)
export const SUPPORTED_SHAPES = new Set(['note', 'geo', 'text', 'frame', 'arrow', 'mirro']);
export const shapeId = (id: string) => `shape:${id}` as TLShapeId;
export const objectId = (s: string) => s.slice('shape:'.length);

const plain = (editor: Editor, rt: unknown) => {
  try {
    return rt ? renderPlaintextFromRichText(editor, rt as never) : '';
  } catch {
    return '';
  }
};
const COLORS = new Set<string>(DefaultColorStyle.values);
const colorProp = (c: string | undefined): { color?: TLDefaultColorStyle } => (c && COLORS.has(c) ? { color: c as TLDefaultColorStyle } : {});

export function fromShape(editor: Editor, s: TLShape): BoardObject | null {
  const b = editor.getShapePageBounds(s);
  if (!b) return null;
  const p = s.props as Record<string, unknown>;
  const meta = s.meta as { w?: number; h?: number };
  const base = { id: objectId(s.id), x: b.x, y: b.y, w: b.w, h: b.h, ...styleFields(s) };
  // every shape is a direct child of the page here (see flatten in bindTldraw), so the document's
  // parentId (set by the test hooks or AI) is left as it is
  const parentId = undefined;
  switch (s.type) {
    case 'note': {
      // meta keeps the requested size while the note is still drawn at that scale
      const sized = typeof meta.w === 'number' && typeof meta.h === 'number' && Math.abs(meta.w - b.w) < 1;
      return {
        ...base,
        type: 'sticky',
        w: sized ? meta.w! : b.w,
        h: !sized ? b.h : p.growY ? Math.max(meta.h!, b.h) : meta.h!,
        text: plain(editor, p.richText),
        color: p.color as string,
        parentId,
      };
    }
    case 'geo':
      return {
        ...base,
        type: p.geo === 'ellipse' ? 'ellipse' : 'rect',
        text: plain(editor, p.richText),
        color: p.color as string,
        parentId,
      };
    case 'text': {
      // tldraw sizes text height from the font; meta keeps the requested height while the width is unchanged
      const sized = typeof meta.h === 'number' && typeof meta.w === 'number' && Math.abs(meta.w - b.w) < 1;
      return { ...base, type: 'text', h: sized ? Math.max(meta.h!, b.h) : b.h, text: plain(editor, p.richText), color: p.color as string, parentId };
    }
    case 'frame':
      return { ...base, type: 'frame', text: String(p.name ?? ''), parentId };
    case 'arrow': {
      const bs = editor.getBindingsFromShape<TLArrowBinding>(s, 'arrow');
      const from = bs.find((x) => x.props.terminal === 'start');
      const to = bs.find((x) => x.props.terminal === 'end');
      // a connector runs from (x, y) to (x + w, y + h), so it is stored from its end points, not its
      // bounds (an arrow drawn up or left has a negative w or h)
      const info = getArrowInfo(editor, s as never);
      const line = { ...base };
      if (info?.isValid) {
        const t = editor.getShapePageTransform(s);
        const a = t.applyToPoint(info.start.handle);
        const z = t.applyToPoint(info.end.handle);
        Object.assign(line, { x: a.x, y: a.y, w: z.x - a.x, h: z.y - a.y });
      }
      return {
        ...line,
        type: 'connector',
        text: plain(editor, p.richText),
        color: p.color as string,
        fromId: from ? objectId(from.toId) : null,
        toId: to ? objectId(to.toId) : null,
        parentId,
      };
    }
  }
  return null;
}

export function toShape(o: BoardObject): TLShapePartial {
  const common = { id: shapeId(o.id), x: o.x, y: o.y, ...placeOf(o) };
  switch (o.type) {
    case 'sticky':
      return {
        ...common,
        type: 'note',
        meta: { w: o.w, h: o.h },
        props: { richText: toRichText(o.text), scale: Math.max(o.w, 20) / NOTE_SIZE, ...styleProps('note', o), ...colorProp(o.color) },
      };
    case 'rect':
    case 'ellipse':
      return {
        ...common,
        type: 'geo',
        props: { geo: o.type === 'rect' ? 'rectangle' : 'ellipse', w: o.w, h: o.h, growY: 0, richText: toRichText(o.text), ...styleProps('geo', o), ...colorProp(o.color) },
      };
    case 'text':
      return {
        ...common,
        type: 'text',
        meta: { w: Math.max(o.w, 10), h: o.h },
        props: { richText: toRichText(o.text), w: Math.max(o.w, 10) / (o.scale ?? 1), autoSize: false, ...styleProps('text', o), ...colorProp(o.color) },
      };
    case 'frame':
      return { ...common, type: 'frame', props: { w: o.w, h: o.h, name: o.text } };
    case 'connector':
      return {
        ...common,
        type: 'arrow',
        props: { start: { x: 0, y: 0 }, end: { x: o.w, y: o.h }, richText: toRichText(o.text), ...styleProps('arrow', o), ...colorProp(o.color) },
      };
  }
}

// Makes the arrow's bindings match fromId / toId. An end that points to nothing, to the connector
// itself or to another connector is left unattached.
export function syncArrowBindings(editor: Editor, o: BoardObject) {
  const arrow = editor.getShape(shapeId(o.id));
  if (!arrow || arrow.type !== 'arrow') return;
  const have = editor.getBindingsFromShape<TLArrowBinding>(arrow, 'arrow');
  for (const terminal of ['start', 'end'] as const) {
    const target = terminal === 'start' ? o.fromId : o.toId;
    const cur = have.find((b) => b.props.terminal === terminal);
    const wantedShape = target ? editor.getShape(shapeId(target)) : undefined;
    const wanted = wantedShape && wantedShape.id !== arrow.id && wantedShape.type !== 'arrow' ? wantedShape.id : null;
    if (cur && cur.toId !== wanted) editor.deleteBindings([cur]);
    if (wanted && (!cur || cur.toId !== wanted)) {
      editor.createBindings([
        {
          id: createBindingId(),
          type: 'arrow',
          fromId: arrow.id,
          toId: wanted,
          props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' },
        },
      ]);
    }
  }
}

// Runs fn on the whole list; if tldraw refuses it (one bad record fails the batch), runs it item by
// item and skips the ones that still fail. Returns the items that were not applied.
function each<T>(items: T[], fn: (items: T[]) => void): T[] {
  if (!items.length) return [];
  try {
    fn(items);
    return [];
  } catch {
    const failed: T[] = [];
    for (const item of items) {
      try {
        fn([item]);
      } catch {
        failed.push(item);
      }
    }
    return failed;
  }
}

// Remote shapes are written as complete records, like tldraw's own sync does. editor.createShapes runs
// each shape's onBeforeCreate, which measures its label in the DOM a second time (tldraw measures it
// again for the shape's bounds anyway). Labels then do not grow the shape (growY) until next edited.
function putNewShapes(editor: Editor, partials: TLShapePartial[]): TLShapePartial[] {
  const pageId = editor.getCurrentPageId();
  const indices = getIndicesAbove(editor.getHighestIndexForParent(pageId), partials.length);
  const pile = editor.getSortedChildIdsForParent(pageId);
  let low = pile.length ? editor.getShape(pile[0]!)?.index : indices[0];
  const lowest = () => (low = getIndexBelow(low));
  const records = partials.map((p, i) => {
    const util = editor.getShapeUtil(p.type);
    return {
      typeName: 'shape',
      id: p.id,
      type: p.type,
      x: p.x ?? 0,
      y: p.y ?? 0,
      rotation: 0,
      // a frame without a stored place (the AI, the test hooks) goes behind what is already there
      index: p.index ?? (p.type === 'frame' ? lowest() : indices[i]),
      parentId: pageId,
      isLocked: false,
      opacity: p.opacity ?? 1,
      meta: { ...(p.meta ?? {}) },
      props: { ...util.getDefaultProps(), ...(p.props ?? {}) },
    } as TLShape;
  });
  const failed = new Set(each(records, (r) => editor.store.put(r)));
  return partials.filter((_, i) => failed.has(records[i]));
}

export type TldrawBinding = {
  // resolves when every object of the first sync is in tldraw (they are copied in chunks)
  loaded: Promise<void>;
  // resolves after the first chunk (the objects nearest the camera) is in tldraw
  firstChunk: Promise<void>;
  // object ids that could not be drawn (missing or strange fields)
  skipped: Set<string>;
  setReadOnly(readOnly: boolean): void;
  dispose(): void;
};

// First-load order: objects nearest the camera first, connectors last (their ends must exist to bind).
// The first chunk holds only what is on screen, so the first view needs the fewest text measurements.
function loadOrder(editor: Editor, board: SyncedBoard, chunkSize: number): string[][] {
  const view = editor.getViewportPageBounds();
  const c = view.center;
  const all = board.all();
  const dist = (o: BoardObject) => (o.x + o.w / 2 - c.x) ** 2 + (o.y + o.h / 2 - c.y) ** 2;
  const onScreen = (o: BoardObject) => o.x < view.maxX && o.x + Math.abs(o.w) > view.minX && o.y < view.maxY && o.y + Math.abs(o.h) > view.minY;
  const shapes = all.filter((o) => o.type !== 'connector').sort((a, b) => dist(a) - dist(b));
  const connectors = all.filter((o) => o.type === 'connector');
  const first = shapes.filter(onScreen).slice(0, chunkSize);
  const firstIds = new Set(first.map((o) => o.id));
  const rest = [...shapes.filter((o) => !firstIds.has(o.id)), ...connectors].map((o) => o.id);
  const chunks: string[][] = first.length ? [first.map((o) => o.id)] : [];
  for (let i = 0; i < rest.length; i += chunkSize) chunks.push(rest.slice(i, i + chunkSize));
  return chunks;
}

// How board objects become shapes and back. The default is the mapping above; speed/fast-mapping.ts
// draws stickies, rects, ellipses and text with the light 'mirro' shape instead. toShape gets the
// shape already on the canvas (if any), so a mapping can keep its type instead of replacing it.
export type ShapeMapping = { toShape(o: BoardObject, cur?: TLShape): TLShapePartial; fromShape(editor: Editor, s: TLShape): BoardObject | null };

export function bindTldraw(
  editor: Editor,
  board: SyncedBoard,
  opts: { readOnly: boolean; loadChunk?: number; mapping?: ShapeMapping },
): TldrawBinding {
  const map = opts.mapping ?? { toShape, fromShape };
  let readOnly = opts.readOnly;
  const skipped = new Set<string>();
  editor.updateInstanceState({ isReadonly: readOnly });

  // Yjs -> tldraw. mergeRemoteChanges marks these changes as remote: the listener below ignores them
  // (no echo) and tldraw keeps them out of its own history.
  // tldraw then tidies up by itself (an arrow gets another place in the pile, for example) and marks that as
  // the user's work. Those records are remembered here and not written: nobody made that change, and an
  // AI result that looks edited could no longer be undone.
  let applying = false;
  const tidied = new Map<TLShapeId, TLShape>();
  const stopTidyWatch = editor.sideEffects.registerAfterChangeHandler('shape', (_prev, next, source) => {
    if (applying && source === 'user') tidied.set(next.id, next);
  });
  const apply = (ids: Iterable<string>) => {
    applying = true;
    try {
      applyRemote(ids);
    } finally {
      applying = false;
    }
  };
  const applyRemote = (ids: Iterable<string>) => {
    editor.store.mergeRemoteChanges(() => {
      // tldraw ignores shape edits while read-only, but viewers must still see other people's changes.
      // Lifted only inside this synchronous transaction, so no user input can slip in.
      if (readOnly) editor.updateInstanceState({ isReadonly: false });
      try {
        // a shape this user locked must still follow everyone else's changes
        editor.run(() => applyIds(ids), { ignoreShapeLock: true });
      } catch (e) {
        console.warn('canvas: could not apply a remote change', e);
      } finally {
        if (readOnly) editor.updateInstanceState({ isReadonly: true });
      }
    });
  };
  const applyIds = (ids: Iterable<string>) => {
    const creates: TLShapePartial[] = [];
    const updates: TLShapePartial[] = [];
    const removes: TLShapeId[] = [];
    const connectors: BoardObject[] = [];
    const replaced = new Set<string>();
    for (const id of ids) {
      const o = board.get(id);
      const cur = editor.getShape(shapeId(id));
      if (!o) {
        // deleted, or no longer drawable: it disappears instead of breaking the canvas
        if (cur) removes.push(cur.id);
        if (board.objects.has(id)) skipped.add(id);
        else skipped.delete(id);
        continue;
      }
      skipped.delete(id);
      const rec = map.toShape(o, cur);
      if (cur && cur.type !== rec.type) {
        removes.push(cur.id);
        creates.push(rec);
        replaced.add(id);
      } else if (cur) {
        updates.push(rec);
      } else creates.push(rec);
      if (o.type === 'connector') connectors.push(o);
    }
    each(removes, (r) => editor.deleteShapes(r));
    for (const p of putNewShapes(editor, creates)) skipped.add(objectId(p.id));
    for (const p of each(updates, (u) => editor.updateShapes(u))) skipped.add(objectId(p.id));
    // deleting a replaced shape also deleted the arrow bindings to it: bind those connectors again
    if (replaced.size) {
      const queued = new Set(connectors.map((c) => c.id));
      for (const c of board.all())
        if (c.type === 'connector' && !queued.has(c.id) && ((c.fromId && replaced.has(c.fromId)) || (c.toId && replaced.has(c.toId)))) connectors.push(c);
    }
    for (const c of connectors) {
      try {
        syncArrowBindings(editor, c);
      } catch {
        /* leave this connector unattached */
      }
    }
  };
  const stopObserving = board.onExternalChange(apply);
  // The board document has no pages: everything lives on the page the canvas opened with.
  const homePage = editor.getCurrentPageId();
  // Every shape stays a direct child of that page (frames.ts moves the contents of a dragged frame). tldraw would otherwise put shapes dropped into a
  // frame inside it on this tab only; moving or deleting the frame would then move or delete them here
  // but not in the document. The frame still draws behind them; its contents are not clipped.
  const flatten = (next: TLShape, prev?: TLShape): TLShape => {
    if (next.parentId === homePage) return next;
    // a shape that already lies above the frame keeps its place in the pile
    const parent = next.parentId.startsWith('shape:') ? editor.getShape(next.parentId as TLShapeId) : undefined;
    const stays = prev?.parentId === homePage && parent && prev.index > parent.index;
    const index = stays ? prev.index : getIndexAbove(editor.getHighestIndexForParent(homePage));
    // "move to another page": the shape stays where it is on the board's page
    if (!next.parentId.startsWith('shape:')) return { ...next, parentId: homePage, index };
    const t = editor.getShapePageTransform(next.parentId as TLShapeId);
    if (!t) return { ...next, parentId: homePage, index };
    const pt = t.applyToPoint({ x: next.x, y: next.y });
    return { ...next, parentId: homePage, x: pt.x, y: pt.y, rotation: next.rotation + t.rotation(), index };
  };
  // a frame drawn around existing shapes goes behind them, or it would cover them
  const behind = (next: TLShape, source: 'remote' | 'user'): TLShape => {
    const first = editor.getSortedChildIdsForParent(homePage)[0];
    return source === 'user' && next.type === 'frame' && first ? { ...next, index: getIndexBelow(editor.getShape(first)?.index) } : next;
  };
  const stopFlatCreate = editor.sideEffects.registerBeforeCreateHandler('shape', (next, source) => behind(flatten(next), source));
  const stopFlatChange = editor.sideEffects.registerBeforeChangeHandler('shape', (prev, next) => flatten(next, prev));
  // pages are not added or switched to; a page made anyway (menus, shortcuts) is removed again
  const stopPageSwitch = editor.sideEffects.registerBeforeChangeHandler('instance', (_prev, next) =>
    next.currentPageId === homePage ? next : { ...next, currentPageId: homePage },
  );
  const stopNewPage = editor.sideEffects.registerAfterCreateHandler('page', (page) => {
    if (page.id === homePage) return;
    queueMicrotask(() => {
      try {
        if (editor.getPage(page.id)) editor.deletePage(page.id);
      } catch {
        /* already gone */
      }
    });
  });
  // tldraw measures every text label to index the shapes (about 2.5 ms per label), so a big board is
  // copied in chunks across frames: the visible part shows at once and the page stays responsive.
  // Changes arriving meanwhile are applied as usual; apply always reads the latest Yjs state.
  let disposed = false;
  let firstDone: () => void = () => {};
  const firstChunk = new Promise<void>((r) => (firstDone = r));
  const loaded = new Promise<void>((resolve) => {
    const chunks = loadOrder(editor, board, opts.loadChunk ?? 200);
    const next = () => {
      if (disposed) return resolve();
      const chunk = chunks.shift();
      if (chunk) apply(chunk);
      firstDone();
      if (!chunks.length) return resolve();
      // the first chunk is what is on screen: let it be painted before the rest is copied
      if (first) requestAnimationFrame(() => setTimeout(next));
      else requestAnimationFrame(next);
      first = false;
    };
    let first = true;
    next();
  });

  // tldraw -> Yjs, only for changes made by the user on this tab
  const stopListening = editor.store.listen(
    ({ changes }) => {
      if (readOnly) return;
      const touched = new Set<TLShapeId>();
      const removed: string[] = [];
      const unsupported: TLShapeId[] = [];
      const touch = (r: { typeName: string; id: string; fromId?: string; type?: string }) => {
        if (r.typeName === 'shape') {
          // drawings, images and other shapes the board document cannot hold are removed again
          if (!SUPPORTED_SHAPES.has(r.type ?? '')) unsupported.push(r.id as TLShapeId);
          else touched.add(r.id as TLShapeId);
        }
        if (r.typeName === 'binding') touched.add(r.fromId as TLShapeId);
      };
      Object.values(changes.added).forEach(touch);
      Object.values(changes.updated).forEach(([, r]) => touch(r));
      for (const r of Object.values(changes.removed)) {
        if (r.typeName === 'shape') {
          // a shape removed and put back in the same change (for example moved between pages) stays
          if (SUPPORTED_SHAPES.has((r as TLShape).type) && !editor.getShape(r.id as TLShapeId)) removed.push(objectId(r.id));
        } else touch(r);
      }
      const ups: BoardObject[] = [];
      for (const id of touched) {
        const s = editor.getShape(id);
        if (s && tidied.get(id) === s) continue;
        const o = s && map.fromShape(editor, s);
        if (o) ups.push(o);
      }
      tidied.clear();
      if (ups.length || removed.length) board.writeFromLibrary(ups, removed);
      if (unsupported.length) queueMicrotask(() => editor.deleteShapes(unsupported.filter((id) => editor.getShape(id))));
    },
    { source: 'user', scope: 'document' },
  );

  return {
    loaded,
    firstChunk,
    skipped,
    setReadOnly(v) {
      readOnly = v;
      editor.updateInstanceState({ isReadonly: v });
    },
    dispose() {
      disposed = true;
      stopObserving();
      stopListening();
      stopTidyWatch();
      stopFlatCreate();
      stopFlatChange();
      stopPageSwitch();
      stopNewPage();
    },
  };
}

// Pass to <Tldraw overrides={...}>: the undo/redo buttons and Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y use the Yjs
// undo manager, which only reverts this user's own changes. tldraw enables these actions from its
// own history (empty here), so isEnabled must follow the Yjs stacks instead.
// Tools that make shapes the board document cannot hold (draw, highlighter, line) are removed.
export function canvasOverrides(board: SyncedBoard): TLUiOverrides {
  const um = board.undoManager;
  const state = atom('yjs-undo-state', { canUndo: um.canUndo(), canRedo: um.canRedo() });
  const refresh = () => state.set({ canUndo: um.canUndo(), canRedo: um.canRedo() });
  for (const ev of ['stack-item-added', 'stack-item-popped', 'stack-cleared'] as const) um.on(ev, refresh);
  return {
    actions(_editor, actions) {
      actions.undo = { ...actions.undo, isEnabled: () => state.get().canUndo, onSelect: () => board.undo() };
      actions.redo = { ...actions.redo, kbd: 'cmd+shift+z,ctrl+shift+z,ctrl+y', isEnabled: () => state.get().canRedo, onSelect: () => board.redo() };
      // the board stores no angle, so a turned shape would look different for everybody else
      delete actions['rotate-cw'];
      delete actions['rotate-ccw'];
      // nor groups, locks, pictures or embeds: these would exist on this screen only
      for (const id of ['group', 'ungroup', 'toggle-lock', 'unlock-all', 'insert-media', 'insert-embed', 'convert-to-embed', 'convert-to-bookmark', 'open-embed-link', 'edit-link', 'toggle-transparent'])
        delete actions[id];
      return actions;
    },
    tools(_editor, tools) {
      for (const t of ['draw', 'highlight', 'line', 'star', 'cloud']) delete tools[t];
      return tools;
    },
  };
}
