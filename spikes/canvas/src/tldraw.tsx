// Spike page only (not for task 06): mounts tldraw on a real board and exposes window.spike to the checks.
// URL: /tldraw.html?board=<id>&token=<jwt>&user=<name>&role=editor|commenter|viewer
import { createRoot } from 'react-dom/client';
import { Tldraw, Editor, TLShapePartial, getArrowInfo, toRichText } from 'tldraw';
import 'tldraw/tldraw.css';
import * as Y from 'yjs';
import { SyncedBoard } from './bridge/board';
import { BoardObject, Fields, ObjType } from './bridge/doc';
import { applyAiRun } from './bridge/ai-runs';
import { TldrawBinding, bindTldraw, fromShape, shapeId, syncArrowBindings, toShape, undoOverrides } from './bridge/tldraw-bridge';

const q = new URLSearchParams(location.search);
const role = q.get('role') ?? 'editor';
const board = new SyncedBoard({
  syncUrl: q.get('sync') ?? 'ws://127.0.0.1:4300/sync',
  boardId: q.get('board')!,
  token: q.get('token')!,
  user: { id: q.get('user') ?? 'anon', name: q.get('user') ?? 'anon' },
});
const overrides = undoOverrides(board);
// ms since navigation: tldraw mounted, Yjs document synced, first chunk copied and painted, all objects copied
const timings: Record<string, number> = {};
// main-thread tasks over 50 ms (the page cannot react to input while one runs)
const longTasks: number[] = [];
new PerformanceObserver((l) => l.getEntries().forEach((e) => longTasks.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: true });

export type PanStats = { frames: number; avgFps: number; p95FrameMs: number; maxFrameMs: number; longFrames: number };

function measurePan(pan: (dx: number, dy: number) => void, durationMs: number): Promise<PanStats> {
  return new Promise((resolve) => {
    const deltas: number[] = [];
    let last = performance.now();
    const start = last;
    const tick = (now: number) => {
      deltas.push(now - last);
      last = now;
      pan(-15, -6);
      if (now - start < durationMs) requestAnimationFrame(tick);
      else {
        const d = deltas.slice(1).sort((a, b) => a - b);
        const total = d.reduce((a, b) => a + b, 0);
        resolve({
          frames: d.length,
          avgFps: Math.round((d.length / total) * 10000) / 10,
          p95FrameMs: Math.round(d[Math.floor(d.length * 0.95)] * 10) / 10,
          maxFrameMs: Math.round(d[d.length - 1] * 10) / 10,
          longFrames: d.filter((x) => x > 50).length,
        });
      }
    };
    requestAnimationFrame(tick);
  });
}

// mixed board: 5% connectors, 2% frames, the rest stickies, rects, ellipses and text
function makeObjects(n: number, prefix: string): BoardObject[] {
  const out: BoardObject[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 50) * 260;
    const y = Math.floor(i / 50) * 260;
    const id = `${prefix}${i}`;
    if (i % 20 === 19) {
      out.push({ id, type: 'connector', x, y, w: 100, h: 0, text: '', fromId: `${prefix}${i - 1}`, toId: `${prefix}${i - 2}` });
      continue;
    }
    const type: ObjType = i % 50 === 0 ? 'frame' : (['sticky', 'sticky', 'rect', 'ellipse', 'text'] as const)[i % 5];
    out.push({ id, type, x, y, w: 200, h: type === 'text' ? 40 : 200, text: `item ${i}` });
  }
  return out;
}

function expose(editor: Editor, binding: TldrawBinding) {
  const spike = {
    role,
    board,
    editor,
    binding,
    ready: true,
    timings,
    longTasks,
    libCount: () => editor.getCurrentPageShapeIds().size,
    libObjects: () =>
      editor
        .getCurrentPageShapes()
        .map((s) => fromShape(editor, s))
        .filter((o): o is BoardObject => !!o),
    libObject: (id: string) => {
      const s = editor.getShape(shapeId(id));
      return s ? fromShape(editor, s) : null;
    },
    // user actions through tldraw's own API (the same calls its tools make)
    userCreate: (o: BoardObject) => {
      editor.createShape(toShape(o));
      if (o.type === 'connector') syncArrowBindings(editor, o);
    },
    userEditText: (id: string, text: string) => {
      const s = editor.getShape(shapeId(id))!;
      if (s.type === 'frame') editor.updateShape({ id: s.id, type: 'frame', props: { name: text } });
      else editor.updateShape({ id: s.id, type: s.type, props: { richText: toRichText(text) } } as TLShapePartial);
    },
    userMove: (id: string, x: number, y: number) => {
      const s = editor.getShape(shapeId(id))!;
      editor.updateShape({ id: s.id, type: s.type, x, y });
    },
    toScreen: (x: number, y: number) => {
      const p = editor.pageToViewport({ x, y });
      const r = editor.getContainer().getBoundingClientRect();
      return { x: p.x + r.left, y: p.y + r.top };
    },
    connectorEnds: (id: string) => {
      const s = editor.getShape(shapeId(id));
      const info =
        s &&
        (getArrowInfo(editor, s as never) as
          { start: { point: { x: number; y: number } }; end: { point: { x: number; y: number } } } | undefined);
      if (!s || !info) return null;
      const t = editor.getShapePageTransform(s);
      return { start: t.applyToPoint(info.start.point), end: t.applyToPoint(info.end.point) };
    },
    pan: (dx: number, dy: number) => {
      const c = editor.getCamera();
      editor.setCamera({ x: c.x + dx, y: c.y + dy, z: c.z });
    },
    setCamera: (x: number, y: number, z: number) => editor.setCamera({ x, y, z }),
    measurePan: (ms = 3000) => measurePan(spike.pan, ms),
    makeObjects,
    toShape,
    // stand-in for the AI worker: same function the server will call, on a separate Y.Doc
    // whose update is sent through this tab's connection with origin "ai"
    aiRun: (runId: string, created: BoardObject[], changed: { id: string; fields: Fields }[]) => {
      const tmp = new Y.Doc();
      Y.applyUpdate(tmp, Y.encodeStateAsUpdate(board.doc));
      const sv = Y.encodeStateVector(tmp);
      applyAiRun(tmp, runId, created, changed);
      Y.applyUpdate(board.doc, Y.encodeStateAsUpdate(tmp, sv), 'ai');
    },
  };
  (window as unknown as { spike: typeof spike }).spike = spike;
}

function App() {
  return (
    <Tldraw
      overrides={overrides}
      onMount={(editor) => {
        timings.mounted = performance.now();
        board.whenSynced().then(() => {
          timings.synced = performance.now();
          const binding = bindTldraw(editor, board, { readOnly: role !== 'editor' && role !== 'owner', loadChunk: Number(q.get('chunk') ?? 200) || Infinity });
          timings.firstChunk = performance.now();
          requestAnimationFrame(() => requestAnimationFrame(() => (timings.firstPaint = performance.now())));
          binding.loaded.then(() => {
            timings.applied = performance.now();
            expose(editor, binding);
          });
        });
      }}
    />
  );
}

createRoot(document.getElementById('root')!).render(<App />);
