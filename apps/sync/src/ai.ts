import * as Y from 'yjs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { MAX_OBJECTS, NEEDS_POSITIVE_SIZE, OBJECT_TYPES, fields } from './objects.js';

// AI results (decisions 5, 6 and 7). The ai-worker sends a finished result here through an internal call.
// The result is applied as ONE Yjs transaction, so everyone sees it at once, and a run record is stored in the
// board data itself: doc.getMap('ai_runs') maps the run id (= the job id) to what the run created and changed.
// Because the record lives in the document, any editor can undo it later, even after a reload.

export const AI_KINDS = ['cluster', 'diagram', 'summary'] as const;
const REF_FIELDS = ['parentId', 'fromId', 'toId'] as const;

const ref = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const objectId = z.string().min(1).max(64);

const createOp = z
  .object({
    ref,
    type: z.enum(OBJECT_TYPES),
    x: fields.x,
    y: fields.y,
    w: fields.w,
    h: fields.h,
    text: fields.text,
    color: fields.color.optional(),
    // links to objects created by the same run use refs; links to existing objects use ids
    parentRef: ref.optional(),
    fromRef: ref.optional(),
    toRef: ref.optional(),
    parentId: objectId.optional(),
    fromId: objectId.optional(),
    toId: objectId.optional(),
  })
  .refine((b) => !NEEDS_POSITIVE_SIZE(b.type) || (b.w >= 0 && b.h >= 0), { message: 'w and h must not be negative' });

const updateOp = z.object({
  id: objectId,
  x: fields.x.optional(),
  y: fields.y.optional(),
  w: fields.w.optional(),
  h: fields.h.optional(),
  text: fields.text.optional(),
  color: fields.color.optional(),
  parentId: objectId.nullable().optional(),
  parentRef: ref.optional(),
});

export const applyBody = z.object({
  runId: z.uuid(),
  boardId: z.uuid(),
  userId: z.uuid(),
  kind: z.enum(AI_KINDS),
  create: z.array(createOp).max(500),
  update: z.array(updateOp).max(500),
});
export type ApplyBody = z.infer<typeof applyBody>;

type Fields = Record<string, unknown>;
export interface RunRecord {
  id: string;
  kind: (typeof AI_KINDS)[number];
  userId: string;
  createdAt: string;
  // object id -> every field as the AI created it
  created: Record<string, Fields>;
  // the worker's ref -> the new object id, so a repeated apply can answer with the same ids
  refs?: Record<string, string>;
  // object id -> the fields the AI changed: their value before (null = was not set) and after
  changed: Record<string, { before: Fields; after: Fields }>;
  undone: boolean;
  undoneBy?: string;
  undoneAt?: string;
  undoResult?: { removed: number; restored: number; kept: number };
}

const runsOf = (doc: Y.Doc) => doc.getMap<RunRecord>('ai_runs');
const objectsOf = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('objects');

export type ApplyResult =
  | { status: 'applied'; ids: Record<string, string> }
  | { status: 'duplicate'; ids: Record<string, string> }
  | { status: 'invalid'; error: string }
  | { status: 'full' };

// Applying the same run twice (a worker that restarted after applying but before saying so) is a no-op.
export function applyRun(doc: Y.Doc, body: ApplyBody, now = new Date()): ApplyResult {
  const runs = runsOf(doc);
  const objects = objectsOf(doc);
  const earlier = runs.get(body.runId);
  if (earlier) return { status: 'duplicate', ids: earlier.refs ?? {} };

  const refs = new Map<string, string>();
  for (const op of body.create) {
    if (refs.has(op.ref)) return { status: 'invalid', error: `duplicate ref ${op.ref}` };
    refs.set(op.ref, randomUUID());
  }
  for (const op of body.create) {
    for (const r of [op.parentRef, op.fromRef, op.toRef]) {
      if (r !== undefined && !refs.has(r)) return { status: 'invalid', error: `unknown ref ${r}` };
    }
  }
  const seen = new Set<string>();
  for (const op of body.update) {
    if (seen.has(op.id)) return { status: 'invalid', error: 'an object is changed twice' };
    seen.add(op.id);
    // the board changed since the worker read it; nothing is applied and the worker tries again
    if (!objects.has(op.id)) return { status: 'invalid', error: 'an object to change no longer exists' };
    if (op.parentRef !== undefined && !refs.has(op.parentRef)) return { status: 'invalid', error: `unknown ref ${op.parentRef}` };
  }
  if (objects.size + body.create.length > MAX_OBJECTS) return { status: 'full' };

  const record: RunRecord = {
    id: body.runId,
    kind: body.kind,
    userId: body.userId,
    createdAt: now.toISOString(),
    created: {},
    refs: Object.fromEntries(refs),
    changed: {},
    undone: false,
  };
  doc.transact(() => {
    for (const op of body.create) {
      const { ref: own, parentRef, fromRef, toRef, ...rest } = op;
      const f: Fields = { ...rest };
      if (parentRef) f.parentId = refs.get(parentRef);
      if (fromRef) f.fromId = refs.get(fromRef);
      if (toRef) f.toId = refs.get(toRef);
      for (const k of Object.keys(f)) if (f[k] === undefined) delete f[k];
      const id = refs.get(own)!;
      objects.set(id, new Y.Map(Object.entries(f)));
      record.created[id] = f;
    }
    for (const op of body.update) {
      const { id, parentRef, ...rest } = op;
      const after: Fields = { ...rest };
      if (parentRef) after.parentId = refs.get(parentRef);
      for (const k of Object.keys(after)) if (after[k] === undefined) delete after[k];
      const o = objects.get(id)!;
      const before: Fields = {};
      for (const [k, v] of Object.entries(after)) {
        before[k] = o.has(k) ? (o.get(k) as unknown) : null;
        o.set(k, v);
      }
      record.changed[id] = { before, after };
    }
    runs.set(body.runId, record);
  }, 'ai');
  return { status: 'applied', ids: Object.fromEntries(refs) };
}

const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
function sameFields(o: Y.Map<unknown>, snapshot: Fields) {
  const now = o.toJSON() as Fields;
  const keys = new Set([...Object.keys(now), ...Object.keys(snapshot)]);
  for (const k of keys) if (!same(now[k], snapshot[k])) return false;
  return true;
}

export type UndoResult =
  | { status: 'missing' }
  | { status: 'already' }
  | { status: 'undone'; removed: string[]; restored: string[]; kept: string[] };

// Decision 7: remove what the run created and put back what it changed, except anything a person has
// edited since; that stays. "Edited since" means its fields no longer match what the AI wrote.
export function undoRun(doc: Y.Doc, runId: string, userId: string, now = new Date()): UndoResult {
  const runs = runsOf(doc);
  const objects = objectsOf(doc);
  const run = runs.get(runId);
  if (!run) return { status: 'missing' };
  if (run.undone) return { status: 'already' };

  const remove = new Set<string>();
  const restore = new Set<string>();
  const kept = new Set<string>();
  for (const [id, snapshot] of Object.entries(run.created)) {
    const o = objects.get(id);
    if (!o) continue; // a person already deleted it
    if (sameFields(o, snapshot)) remove.add(id);
    else kept.add(id);
  }
  for (const [id, { after }] of Object.entries(run.changed)) {
    const o = objects.get(id);
    if (!o) continue;
    if (Object.entries(after).every(([k, v]) => same(o.get(k), v))) restore.add(id);
    else kept.add(id);
  }

  // An object that stays must not be left pointing at a removed one (a person's connector to an AI shape,
  // or a note a person moved inside an AI frame). Such a target stays too, until nothing changes.
  const pointsTo = (id: string, o: Y.Map<unknown>) =>
    REF_FIELDS.map((k) => {
      const ch = restore.has(id) ? run.changed[id] : undefined;
      return ch && k in ch.before ? ch.before[k] : o.get(k);
    }).filter((v): v is string => typeof v === 'string');
  for (let changedSomething = true; changedSomething; ) {
    changedSomething = false;
    objects.forEach((o, id) => {
      if (remove.has(id)) return;
      for (const target of pointsTo(id, o)) {
        if (remove.delete(target)) {
          kept.add(target);
          changedSomething = true;
        }
      }
    });
  }

  doc.transact(() => {
    for (const id of remove) objects.delete(id);
    for (const id of restore) {
      const o = objects.get(id)!;
      for (const [k, v] of Object.entries(run.changed[id].before)) {
        if (v === null) o.delete(k);
        else o.set(k, v);
      }
    }
    runs.set(runId, {
      ...run,
      undone: true,
      undoneBy: userId,
      undoneAt: now.toISOString(),
      undoResult: { removed: remove.size, restored: restore.size, kept: kept.size },
    });
  }, 'ai-undo');
  return { status: 'undone', removed: [...remove], restored: [...restore], kept: [...kept] };
}

export type RunSummary = Omit<RunRecord, 'created' | 'changed'> & { createdCount: number; changedCount: number };

export function listRuns(doc: Y.Doc): RunSummary[] {
  const out: RunSummary[] = [];
  runsOf(doc).forEach((r) => {
    const { created, changed, ...rest } = r;
    out.push({ ...rest, createdCount: Object.keys(created).length, changedCount: Object.keys(changed).length });
  });
  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}
