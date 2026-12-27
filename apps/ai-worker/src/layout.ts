import dagre from '@dagrejs/dagre';
import type { ClusterReply, DiagramReply, SummaryReply } from './reply.js';

// Turns a checked reply into the edit the sync server applies. Positions are board coordinates (also for
// objects inside a frame); parentId only says which frame an object belongs to.

export interface CreateOp {
  ref: string;
  type: 'sticky' | 'rect' | 'ellipse' | 'text' | 'connector' | 'frame';
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  parentRef?: string;
  fromRef?: string;
  toRef?: string;
}
export interface UpdateOp {
  id: string;
  x?: number;
  y?: number;
  parentRef?: string;
}
export interface Edit {
  create: CreateOp[];
  update: UpdateOp[];
}

export interface BoardObject {
  id: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  fromId?: string;
  toId?: string;
}

const PAD = 40;
const HEADER = 60;
const GAP = 20;
const round = (n: number) => Math.round(n);

// Where a new result goes: to the right of everything on the board, so it never covers anyone's work.
export function freeSpot(objects: BoardObject[]) {
  if (objects.length === 0) return { x: 0, y: 0 };
  let right = -Infinity;
  let top = Infinity;
  for (const o of objects) {
    right = Math.max(right, o.x, o.x + o.w);
    top = Math.min(top, o.y, o.y + o.h);
  }
  return { x: round(right + 200), y: round(top) };
}

// Places boxes of any size in one row with the dagre layout library. Returns top-left corners.
function row(sizes: { w: number; h: number }[], gap: number) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'TB', nodesep: gap, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  sizes.forEach((s, i) => g.setNode(String(i), { width: s.w, height: s.h }));
  dagre.layout(g);
  return sizes.map((s, i) => {
    const n = g.node(String(i));
    return { x: n.x - s.w / 2, y: n.y - s.h / 2 };
  });
}

// A square-ish grid inside a frame, for notes of any size.
function grid(items: { w: number; h: number }[]) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(items.length)));
  const cellW = Math.max(...items.map((i) => i.w)) + GAP;
  const cellH = Math.max(...items.map((i) => i.h)) + GAP;
  const rows = Math.ceil(items.length / cols);
  return {
    w: cols * cellW - GAP + 2 * PAD,
    h: rows * cellH - GAP + HEADER + PAD,
    at: (i: number) => ({ x: PAD + (i % cols) * cellW, y: HEADER + Math.floor(i / cols) * cellH }),
  };
}

// Cluster: one frame per theme, in a row starting where the selected notes were; the notes move inside.
export function clusterEdit(reply: ClusterReply, notes: BoardObject[]): Edit {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const origin = { x: Math.min(...notes.map((n) => n.x)), y: Math.min(...notes.map((n) => n.y)) };
  const groups = reply.groups.map((g) => {
    const members = g.noteIds.map((id) => byId.get(id)!);
    return { label: g.label, members, grid: grid(members.map((m) => ({ w: Math.max(m.w, 1), h: Math.max(m.h, 1) }))) };
  });
  const places = row(groups.map((g) => g.grid), 80);
  const edit: Edit = { create: [], update: [] };
  groups.forEach((g, i) => {
    const fx = round(origin.x + places[i].x);
    const fy = round(origin.y + places[i].y);
    const ref = `group${i + 1}`;
    edit.create.push({ ref, type: 'frame', x: fx, y: fy, w: round(g.grid.w), h: round(g.grid.h), text: g.label });
    g.members.forEach((m, j) => {
      const at = g.grid.at(j);
      edit.update.push({ id: m.id, x: round(fx + at.x), y: round(fy + at.y), parentRef: ref });
    });
  });
  return edit;
}

const NODE_W = 180;
const NODE_H = 80;

// Text to diagram: shapes and connectors laid out left to right by dagre, inside one frame.
export function diagramEdit(reply: DiagramReply, title: string, origin: { x: number; y: number }): Edit {
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: 'LR', nodesep: 60, ranksep: 120, marginx: PAD, marginy: PAD });
  g.setDefaultEdgeLabel(() => ({}));
  const refOf = new Map(reply.nodes.map((n, i) => [n.id, `shape${i + 1}`]));
  for (const n of reply.nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H });
  reply.edges.forEach((e, i) => g.setEdge(e.from, e.to, {}, `e${i}`));
  dagre.layout(g);

  const graph = g.graph();
  const top = origin.y + HEADER - PAD;
  const edit: Edit = {
    create: [
      {
        ref: 'diagram',
        type: 'frame',
        x: round(origin.x),
        y: round(origin.y),
        w: round(graph.width ?? NODE_W + 2 * PAD),
        h: round((graph.height ?? NODE_H + 2 * PAD) + HEADER - PAD),
        text: title.slice(0, 200),
      },
    ],
    update: [],
  };
  for (const n of reply.nodes) {
    const p = g.node(n.id);
    edit.create.push({
      ref: refOf.get(n.id)!,
      type: n.shape,
      x: round(origin.x + p.x - NODE_W / 2),
      y: round(top + p.y - NODE_H / 2),
      w: NODE_W,
      h: NODE_H,
      text: n.label,
      parentRef: 'diagram',
    });
  }
  reply.edges.forEach((e, i) => {
    // dagre's first and last points lie on the borders of the two shapes
    const pts = g.edge(e.from, e.to, `e${i}`).points ?? [];
    const a = pts[0] ?? g.node(e.from);
    const b = pts[pts.length - 1] ?? g.node(e.to);
    edit.create.push({
      ref: `link${i + 1}`,
      type: 'connector',
      x: round(origin.x + a.x),
      y: round(top + a.y),
      w: round(b.x - a.x),
      h: round(b.y - a.y),
      text: e.label ?? '',
      fromRef: refOf.get(e.from)!,
      toRef: refOf.get(e.to)!,
      parentRef: 'diagram',
    });
  });
  return edit;
}

const SUMMARY_W = 560;
const ACTION = { w: 260, h: 140 };
const LINE_H = 24 * 1.35; // a line of medium text on the canvas
const SPACE = 8;

// How high the canvas draws a text of this width. It rounds up: a little space is fine, text under a note is not.
export function textHeight(text: string, w: number) {
  const wide = (s: string) => [...s].reduce((n, c) => n + (c > '\u2e7f' ? 26 : /[A-Zmw@%]/.test(c) ? 19 : 14.3), 0);
  let lines = 0;
  for (const part of text.split('\n')) {
    lines++;
    let at = 0;
    for (const word of part.split(/\s+/)) {
      const n = wide(word);
      if (at && at + SPACE + n > w) { lines++; at = 0; }
      at += (at ? SPACE : 0) + n;
      // a word longer than a line is broken over the next ones
      while (at > w) { lines++; at -= w; }
    }
  }
  return Math.ceil(lines * LINE_H);
}

// Summary: a frame with the summary text on top and one sticky note per action item below it.
export function summaryEdit(reply: SummaryReply, origin: { x: number; y: number }): Edit {
  const actions = grid(reply.actions.map(() => ACTION));
  const w = Math.max(SUMMARY_W + 2 * PAD, actions.w);
  const textW = w - 2 * PAD;
  const textH = textHeight(reply.summary, textW);
  const h = HEADER + textH + (reply.actions.length ? actions.h - HEADER + GAP : PAD);
  const fx = round(origin.x);
  const fy = round(origin.y);
  const edit: Edit = {
    create: [
      { ref: 'summary', type: 'frame', x: fx, y: fy, w: round(w), h: round(h), text: 'Board summary' },
      { ref: 'text', type: 'text', x: fx + PAD, y: fy + HEADER, w: round(textW), h: textH, text: reply.summary, parentRef: 'summary' },
    ],
    update: [],
  };
  reply.actions.forEach((a, i) => {
    const at = actions.at(i);
    edit.create.push({
      ref: `action${i + 1}`,
      type: 'sticky',
      x: fx + at.x,
      y: fy + textH + GAP + at.y,
      w: ACTION.w,
      h: ACTION.h,
      text: a,
      parentRef: 'summary',
    });
  });
  return edit;
}
