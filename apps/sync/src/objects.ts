import * as Y from 'yjs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

// Document layout (shared with the canvas): doc.getMap('objects') maps an object id to a
// Y.Map of plain fields. Keeping it flat means any canvas library can be bridged to it.
export const OBJECT_TYPES = ['sticky', 'rect', 'ellipse', 'text', 'connector', 'frame'] as const;
export const MAX_OBJECTS = 20_000;

const num = z.number().finite().min(-1e7).max(1e7);
// a connector runs from (x, y) to (x + w, y + h), so only connectors may have a negative w or h
const size = z.number().finite().min(-1e6).max(1e6);
export const NEEDS_POSITIVE_SIZE = (type: string) => type !== 'connector';

export const fields = {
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

// the look of a shape (apps/web/src/canvas/styles.ts knows the values the canvas can draw)
// a value the canvas cannot use is ignored, like an unknown field, and never makes the request fail
const look = z.string().regex(/^[a-z-]{1,30}$/).optional().catch(undefined);
const lookFields = {
  dash: look,
  fill: look,
  size: look,
  font: look,
  align: look,
  valign: look,
  headStart: look,
  headEnd: look,
  route: look,
  z: z.string().regex(/^[A-Za-z0-9]{1,60}$/).optional().catch(undefined),
  scale: z.number().min(0.01).max(100).optional().catch(undefined),
  bend: z.number().finite().min(-1e6).max(1e6).optional().catch(undefined),
  opacity: z.number().min(0).max(1).optional().catch(undefined),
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
  ...lookFields,
}).refine((b) => !NEEDS_POSITIVE_SIZE(b.type) || (b.w >= 0 && b.h >= 0), { message: 'w and h must not be negative' });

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
  ...lookFields,
});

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

export function patchObject(doc: Y.Doc, id: string, body: z.infer<typeof patchBody>): 'ok' | 'missing' | 'invalid' {
  const o = doc.getMap<Y.Map<unknown>>('objects').get(id);
  if (!o) return 'missing';
  const w = body.w ?? (o.get('w') as number);
  const h = body.h ?? (o.get('h') as number);
  if (NEEDS_POSITIVE_SIZE(String(o.get('type'))) && (w < 0 || h < 0)) return 'invalid';
  doc.transact(() => {
    for (const [k, v] of Object.entries(body)) if (v !== undefined) o.set(k, v);
  }, 'rest');
  return 'ok';
}
