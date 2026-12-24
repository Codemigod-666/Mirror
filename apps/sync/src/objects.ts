import * as Y from 'yjs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

// Document layout (shared with the canvas): doc.getMap('objects') maps an object id to a
// Y.Map of plain fields. Keeping it flat means any canvas library can be bridged to it.
export const OBJECT_TYPES = ['sticky', 'rect', 'ellipse', 'text', 'connector', 'frame'] as const;
export const MAX_OBJECTS = 20_000;

const num = z.number().finite().min(-1e7).max(1e7);
const size = z.number().finite().min(0).max(1e6);

const fields = {
  x: num,
  y: num,
  w: size,
  h: size,
  text: z.string().max(5000),
  color: z.string().max(30),
  fromId: z.string().max(64).nullable(),
  toId: z.string().max(64).nullable(),
  parentId: z.string().max(64).nullable(),
};

export const createBody = z.object({
  type: z.enum(OBJECT_TYPES),
  x: fields.x,
  y: fields.y,
  w: fields.w.default(100),
  h: fields.h.default(100),
  text: fields.text.default(''),
  color: fields.color.optional(),
  fromId: fields.fromId.optional(),
  toId: fields.toId.optional(),
  parentId: fields.parentId.optional(),
}).strict();

export const patchBody = z.object({
  x: fields.x.optional(),
  y: fields.y.optional(),
  w: fields.w.optional(),
  h: fields.h.optional(),
  text: fields.text.optional(),
  color: fields.color.optional(),
  fromId: fields.fromId.optional(),
  toId: fields.toId.optional(),
  parentId: fields.parentId.optional(),
}).strict();

export type ObjectJson = { id: string } & Record<string, unknown>;

export function listObjects(doc: Y.Doc): ObjectJson[] {
  const out: ObjectJson[] = [];
  doc.getMap<Y.Map<unknown>>('objects').forEach((m, id) => out.push({ ...m.toJSON(), id }));
  return out;
}

export function createObject(doc: Y.Doc, body: z.infer<typeof createBody>): string | null {
  const map = doc.getMap<Y.Map<unknown>>('objects');
  if (map.size >= MAX_OBJECTS) return null;
  const id = randomUUID();
  doc.transact(() => {
    const o = new Y.Map<unknown>();
    map.set(id, o);
    for (const [k, v] of Object.entries(body)) if (v !== undefined) o.set(k, v);
  }, 'rest');
  return id;
}

export function patchObject(doc: Y.Doc, id: string, body: z.infer<typeof patchBody>): boolean {
  const o = doc.getMap<Y.Map<unknown>>('objects').get(id);
  if (!o) return false;
  doc.transact(() => {
    for (const [k, v] of Object.entries(body)) if (v !== undefined) o.set(k, v);
  }, 'rest');
  return true;
}
