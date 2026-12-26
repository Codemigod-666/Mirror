// The board document as defined in docs/specs/04-sync-server.md:
// doc.getMap('objects') maps an object id to a Y.Map of flat fields.
// Live edits from other browsers are not checked by the server, so everything read from the
// document goes through cleanObject: an object with a missing or strange field is fixed or skipped,
// never allowed to crash the canvas.
import * as Y from 'yjs';

export const OBJECT_TYPES = ['sticky', 'rect', 'ellipse', 'text', 'connector', 'frame'] as const;
export type ObjType = (typeof OBJECT_TYPES)[number];

export type BoardObject = {
  id: string;
  type: ObjType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color?: string;
  // the look; canvas/styles.ts knows the allowed values and the defaults
  dash?: string;
  fill?: string;
  size?: string;
  font?: string;
  align?: string;
  valign?: string;
  headStart?: string;
  headEnd?: string;
  route?: string;
  bend?: number;
  // how much a text is enlarged by dragging its corner
  scale?: number;
  opacity?: number;
  // the place in the pile of shapes: tldraw's fractional index, compared as text
  z?: string;
  fromId?: string | null;
  toId?: string | null;
  parentId?: string | null;
};
export type Fields = Partial<Omit<BoardObject, 'id' | 'type'>>;

const LOOK = ['dash', 'fill', 'size', 'font', 'align', 'valign', 'headStart', 'headEnd', 'route', 'z'] as const;
export const FIELDS = ['x', 'y', 'w', 'h', 'text', 'color', 'fromId', 'toId', 'parentId', 'bend', 'scale', 'opacity', ...LOOK] as const;

// Same limits as the object test hooks (apps/sync/src/objects.ts)
export const LIMITS = { pos: 1e7, size: 1e6, text: 5000, id: 64, color: 30, look: 60, defaultSize: 100, minSize: 1 } as const;

export const objectsOf = (doc: Y.Doc) => doc.getMap<unknown>('objects');

const isType = (v: unknown): v is ObjType => typeof v === 'string' && (OBJECT_TYPES as readonly string[]).includes(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lim: number) => Math.min(lim, Math.max(-lim, v));
const ref = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= LIMITS.id ? v : null);

// Returns a safe object, or null when it cannot be drawn at all (no known type, or no usable position).
export function cleanObject(id: string, raw: unknown): BoardObject | null {
  if (typeof id !== 'string' || !id || id.length > LIMITS.id) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isType(r.type)) return null;
  if (!finite(r.x) || !finite(r.y)) return null;
  const size = (v: unknown) => {
    if (!finite(v)) return LIMITS.defaultSize;
    const s = clamp(v, LIMITS.size);
    // a connector is a line from (x, y) to (x + w, y + h), so it may point left or up
    return r.type === 'connector' ? s : Math.max(LIMITS.minSize, Math.abs(s));
  };
  const o: BoardObject = {
    id,
    type: r.type,
    x: clamp(r.x, LIMITS.pos),
    y: clamp(r.y, LIMITS.pos),
    w: size(r.w),
    h: size(r.h),
    text: typeof r.text === 'string' ? r.text.slice(0, LIMITS.text) : finite(r.text) ? String(r.text) : '',
  };
  if (typeof r.color === 'string' && r.color.length <= LIMITS.color) o.color = r.color;
  for (const k of LOOK) {
    const v = r[k];
    if (typeof v === 'string' && v.length > 0 && v.length <= LIMITS.look) o[k] = v;
  }
  if (finite(r.bend)) o.bend = clamp(r.bend, LIMITS.size);
  if (finite(r.scale) && r.scale > 0) o.scale = Math.min(100, Math.max(0.01, r.scale));
  if (finite(r.opacity)) o.opacity = Math.min(1, Math.max(0, r.opacity));
  if (o.type === 'connector') {
    o.fromId = ref(r.fromId);
    o.toId = ref(r.toId);
  }
  const parentId = ref(r.parentId);
  if (parentId) o.parentId = parentId;
  return o;
}

export function readObject(doc: Y.Doc, id: string): BoardObject | null {
  const m = objectsOf(doc).get(id);
  return m instanceof Y.Map ? cleanObject(id, m.toJSON()) : null;
}

export function readAll(doc: Y.Doc): BoardObject[] {
  const out: BoardObject[] = [];
  objectsOf(doc).forEach((m, id) => {
    const o = m instanceof Y.Map ? cleanObject(id, m.toJSON()) : null;
    if (o) out.push(o);
  });
  return out;
}

// Writes only the fields that differ, so re-saving an unchanged object produces no Yjs update.
// Must run inside a transaction.
// A field that holds its default and was never stored stays out of the document.
export function putObject(doc: Y.Doc, o: BoardObject, isDefault: (o: BoardObject, field: string, value: unknown) => boolean = () => false) {
  const objects = objectsOf(doc);
  let m = objects.get(o.id);
  if (!(m instanceof Y.Map)) {
    m = new Y.Map();
    objects.set(o.id, m);
  }
  const map = m as Y.Map<unknown>;
  if (map.get('type') !== o.type) map.set('type', o.type);
  for (const k of FIELDS) {
    const v = o[k];
    if (v === undefined || map.get(k) === v || (!map.has(k) && isDefault(o, k, v))) continue;
    map.set(k, v);
  }
}
