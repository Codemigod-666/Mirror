// Two-way binding between a tldraw Editor and a SyncedBoard.
// Mapping (test-hook type -> tldraw shape):
//   sticky -> note (fixed square in tldraw: size = scale * 200; the real w/h are kept in meta)
//   rect / ellipse -> geo (rectangle / ellipse)   text -> text (fixed width)   frame -> frame (name = text)
//   connector -> arrow with arrow bindings to fromId / toId, so it follows the shapes it connects
// Ids: object id "abc" <-> shape id "shape:abc".
import {
  Editor,
  TLArrowBinding,
  TLShape,
  TLShapeId,
  TLShapePartial,
  TLUiOverrides,
  atom,
  createBindingId,
  getIndicesAbove,
  renderPlaintextFromRichText,
  toRichText,
} from 'tldraw';
import { BoardObject } from './doc';
import { SyncedBoard } from './board';

const NOTE_SIZE = 200;
export const shapeId = (id: string) => `shape:${id}` as TLShapeId;
export const objectId = (s: string) => s.slice('shape:'.length);

const plain = (editor: Editor, rt: unknown) => (rt ? renderPlaintextFromRichText(editor, rt as never) : '');

export function fromShape(editor: Editor, s: TLShape): BoardObject | null {
  const b = editor.getShapePageBounds(s);
  if (!b) return null;
  const p = s.props as Record<string, unknown>;
  const meta = s.meta as { w?: number; h?: number };
  const base = { id: objectId(s.id), x: b.x, y: b.y, w: b.w, h: b.h };
  const parentId = s.parentId.startsWith('shape:') ? objectId(s.parentId) : null;
  switch (s.type) {
    case 'note': {
      // meta keeps the requested size while the note is still drawn at that scale
      const sized = meta.w !== undefined && Math.abs(meta.w - b.w) < 1;
      return {
        ...base,
        type: 'sticky',
        w: sized ? meta.w! : b.w,
        h: sized ? meta.h! : b.h,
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
      const sized = meta.h !== undefined && meta.w !== undefined && Math.abs(meta.w - b.w) < 1;
      return { ...base, type: 'text', h: sized ? meta.h! : b.h, text: plain(editor, p.richText), color: p.color as string, parentId };
    }
    case 'frame':
      return { ...base, type: 'frame', text: p.name as string, parentId };
    case 'arrow': {
      const bs = editor.getBindingsFromShape<TLArrowBinding>(s, 'arrow');
      const from = bs.find((x) => x.props.terminal === 'start');
      const to = bs.find((x) => x.props.terminal === 'end');
      return {
        ...base,
        type: 'connector',
        text: plain(editor, p.richText),
        fromId: from ? objectId(from.toId) : null,
        toId: to ? objectId(to.toId) : null,
        parentId,
      };
    }
  }
  return null;
}

export function toShape(o: BoardObject): TLShapePartial {
  const common = { id: shapeId(o.id), x: o.x, y: o.y };
  switch (o.type) {
    case 'sticky':
      return {
        ...common,
        type: 'note',
        meta: { w: o.w, h: o.h },
        props: { richText: toRichText(o.text), scale: Math.max(o.w, 20) / NOTE_SIZE },
      };
    case 'rect':
    case 'ellipse':
      return {
        ...common,
        type: 'geo',
        props: { geo: o.type === 'rect' ? 'rectangle' : 'ellipse', w: o.w, h: o.h, richText: toRichText(o.text) },
      };
    case 'text':
      return {
        ...common,
        type: 'text',
        meta: { w: Math.max(o.w, 10), h: o.h },
        props: { richText: toRichText(o.text), w: Math.max(o.w, 10), autoSize: false },
      };
    case 'frame':
      return { ...common, type: 'frame', props: { w: o.w, h: o.h, name: o.text } };
    case 'connector':
      return { ...common, type: 'arrow', props: { start: { x: 0, y: 0 }, end: { x: o.w, y: o.h }, richText: toRichText(o.text) } };
  }
}

// Makes the arrow's bindings match fromId / toId.
export function syncArrowBindings(editor: Editor, o: BoardObject) {
  const arrow = editor.getShape(shapeId(o.id));
  if (!arrow || arrow.type !== 'arrow') return;
  const have = editor.getBindingsFromShape<TLArrowBinding>(arrow, 'arrow');
  for (const terminal of ['start', 'end'] as const) {
    const target = terminal === 'start' ? o.fromId : o.toId;
    const cur = have.find((b) => b.props.terminal === terminal);
    const wanted = target ? shapeId(target) : null;
    if (cur && cur.toId !== wanted) editor.deleteBindings([cur]);
    if (wanted && (!cur || cur.toId !== wanted) && editor.getShape(wanted)) {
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

// Remote shapes are written as complete records, like tldraw's own sync does. editor.createShapes runs
// each shape's onBeforeCreate, which measures its label in the DOM a second time (tldraw measures it
// again for the shape's bounds anyway). Labels then do not grow the shape (growY) until next edited.
function putNewShapes(editor: Editor, partials: TLShapePartial[]) {
  const pageId = editor.getCurrentPageId();
  const indices = getIndicesAbove(editor.getHighestIndexForParent(pageId), partials.length);
  const records = partials.map((p, i) => {
    const util = editor.getShapeUtil(p.type);
    return {
      typeName: 'shape',
      id: p.id,
      type: p.type,
      x: p.x ?? 0,
      y: p.y ?? 0,
      rotation: 0,
      index: indices[i],
      parentId: pageId,
      isLocked: false,
      opacity: 1,
      meta: { ...(p.meta ?? {}) },
      props: { ...util.getDefaultProps(), ...(p.props ?? {}) },
    } as TLShape;
  });
  editor.store.put(records);
}

export type TldrawBinding = {
  // resolves when every object of the first sync is in tldraw (they are copied in chunks)
  loaded: Promise<void>;
  setReadOnly(readOnly: boolean): void;
  dispose(): void;
};


// First-load order: objects nearest the camera first, connectors last (their ends must exist to bind).
function loadOrder(editor: Editor, board: SyncedBoard, chunkSize: number): string[][] {
  const c = editor.getViewportPageBounds().center;
  const all = board.all();
  const dist = (o: BoardObject) => (o.x + o.w / 2 - c.x) ** 2 + (o.y + o.h / 2 - c.y) ** 2;
  const shapes = all.filter((o) => o.type !== 'connector').sort((a, b) => dist(a) - dist(b));
  const ids = [...shapes, ...all.filter((o) => o.type === 'connector')].map((o) => o.id);
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += chunkSize) chunks.push(ids.slice(i, i + chunkSize));
  return chunks;
}

// Which tldraw shape each object becomes. The default is tldraw's own shapes (below); task 26 adds a
// lighter mapping in src/speed/fast-mapping.ts.
export type ShapeMapping = { toShape(o: BoardObject): TLShapePartial; fromShape(editor: Editor, s: TLShape): BoardObject | null };

export function bindTldraw(
  editor: Editor,
  board: SyncedBoard,
  opts: { readOnly: boolean; loadChunk?: number; mapping?: ShapeMapping },
): TldrawBinding {
  const map = opts.mapping ?? { toShape, fromShape };
  let readOnly = opts.readOnly;
  editor.updateInstanceState({ isReadonly: readOnly });

  // Yjs -> tldraw. mergeRemoteChanges marks these changes as remote: the listener below ignores them
  // (no echo) and tldraw keeps them out of its own history.
  const apply = (ids: Iterable<string>) => {
    editor.store.mergeRemoteChanges(() => {
      // tldraw ignores shape edits while read-only, but viewers must still see other people's changes.
      // Lifted only inside this synchronous transaction, so no user input can slip in.
      if (readOnly) editor.updateInstanceState({ isReadonly: false });
      try {
        applyIds(ids);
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
    for (const id of ids) {
      const o = board.get(id);
      const cur = editor.getShape(shapeId(id));
      if (!o) {
        if (cur) removes.push(cur.id);
        continue;
      }
      const rec = map.toShape(o);
      if (cur && cur.type !== rec.type) {
        removes.push(cur.id);
        creates.push(rec);
      } else if (cur) {
        // the user may have dropped the shape into a frame, which makes its x/y relative
        if (cur.parentId.startsWith('shape:')) {
          const pt = editor.getPointInParentSpace(cur, { x: o.x, y: o.y });
          rec.x = pt.x;
          rec.y = pt.y;
        }
        updates.push(rec);
      } else creates.push(rec);
      if (o.type === 'connector') connectors.push(o);
    }
    if (removes.length) editor.deleteShapes(removes);
    if (creates.length) putNewShapes(editor, creates);
    if (updates.length) editor.updateShapes(updates);
    for (const c of connectors) syncArrowBindings(editor, c);
  };
  const stopObserving = board.onExternalChange(apply);
  // tldraw measures every text label to index the shapes (about 2.5 ms per label), so a big board is
  // copied in chunks across frames: the visible part shows at once and the page stays responsive.
  // Changes arriving meanwhile are applied as usual; apply always reads the latest Yjs state.
  let disposed = false;
  const loaded = new Promise<void>((resolve) => {
    const chunks = loadOrder(editor, board, opts.loadChunk ?? 200);
    const next = () => {
      if (disposed) return resolve();
      const chunk = chunks.shift();
      if (!chunk) return resolve();
      apply(chunk);
      if (chunks.length) requestAnimationFrame(next);
      else resolve();
    };
    next();
  });

  // tldraw -> Yjs, only for changes made by the user on this tab
  const stopListening = editor.store.listen(
    ({ changes }) => {
      if (readOnly) return;
      const touched = new Set<TLShapeId>();
      const removed: string[] = [];
      const touch = (r: { typeName: string; id: string; fromId?: string }) => {
        if (r.typeName === 'shape') touched.add(r.id as TLShapeId);
        if (r.typeName === 'binding') touched.add(r.fromId as TLShapeId);
      };
      Object.values(changes.added).forEach(touch);
      Object.values(changes.updated).forEach(([, r]) => touch(r));
      for (const r of Object.values(changes.removed)) {
        if (r.typeName === 'shape') removed.push(objectId(r.id));
        else touch(r);
      }
      const ups: BoardObject[] = [];
      for (const id of touched) {
        const s = editor.getShape(id);
        const o = s && map.fromShape(editor, s);
        if (o) ups.push(o);
      }
      if (ups.length || removed.length) board.writeFromLibrary(ups, removed);
    },
    { source: 'user', scope: 'document' },
  );

  return {
    loaded,
    setReadOnly(v) {
      readOnly = v;
      editor.updateInstanceState({ isReadonly: v });
    },
    dispose() {
      disposed = true;
      stopObserving();
      stopListening();
    },
  };
}

// Pass to <Tldraw overrides={...}>: the undo/redo buttons and Ctrl+Z / Ctrl+Shift+Z use the Yjs
// undo manager, which only reverts this user's own changes. tldraw enables these actions from its
// own history (empty here), so isEnabled must follow the Yjs stacks instead.
export function undoOverrides(board: SyncedBoard): TLUiOverrides {
  const um = board.undoManager;
  const state = atom('yjs-undo-state', { canUndo: um.canUndo(), canRedo: um.canRedo() });
  const refresh = () => state.set({ canUndo: um.canUndo(), canRedo: um.canRedo() });
  for (const ev of ['stack-item-added', 'stack-item-popped', 'stack-cleared'] as const) um.on(ev, refresh);
  return {
    actions(_editor, actions) {
      actions.undo = { ...actions.undo, isEnabled: () => state.get().canUndo, onSelect: () => board.undo() };
      actions.redo = { ...actions.redo, isEnabled: () => state.get().canRedo, onSelect: () => board.redo() };
      return actions;
    },
  };
}
