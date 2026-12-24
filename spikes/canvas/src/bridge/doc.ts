// The board document as defined in docs/specs/04-sync-server.md:
// doc.getMap('objects') maps an object id to a Y.Map of flat fields.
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
  fromId?: string | null;
  toId?: string | null;
  parentId?: string | null;
};
export type Fields = Partial<Omit<BoardObject, 'id' | 'type'>>;

export const FIELDS = ['x', 'y', 'w', 'h', 'text', 'color', 'fromId', 'toId', 'parentId'] as const;

export const objectsOf = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('objects');

export function readObject(doc: Y.Doc, id: string): BoardObject | null {
  const m = objectsOf(doc).get(id);
  return m ? ({ ...(m.toJSON() as Omit<BoardObject, 'id'>), id } as BoardObject) : null;
}

export function readAll(doc: Y.Doc): BoardObject[] {
  const out: BoardObject[] = [];
  objectsOf(doc).forEach((m, id) => out.push({ ...(m.toJSON() as Omit<BoardObject, 'id'>), id } as BoardObject));
  return out;
}

// Writes only the fields that differ, so re-saving an unchanged object produces no Yjs update.
// Must run inside a transaction.
export function putObject(doc: Y.Doc, o: BoardObject) {
  const objects = objectsOf(doc);
  let m = objects.get(o.id);
  if (!m) {
    m = new Y.Map();
    objects.set(o.id, m);
    m.set('type', o.type);
  }
  for (const k of FIELDS) {
    const v = o[k];
    if (v !== undefined && m.get(k) !== v) m.set(k, v);
  }
}
