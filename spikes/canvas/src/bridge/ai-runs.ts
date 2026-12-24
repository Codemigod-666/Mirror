// AI results that any editor can undo in one step (spec M6.5).
// Pure Yjs functions: the AI worker on the server calls applyAiRun, any editor's browser calls undoAiRun.
//
// Why not Y.UndoManager: it only records transactions made on the same Y.Doc instance after it was
// created. The AI result is written on the server, so in every browser it arrives as a network update
// and no browser undo stack contains it. Instead, the run is recorded inside the shared document.
import * as Y from 'yjs';
import { BoardObject, Fields, FIELDS, objectsOf, putObject } from './doc';

export const runsOf = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('aiRuns');

export type AiUndoResult = { removed: string[]; kept: string[]; restored: number; skipped: number };

// One transaction writes the result and the run record (what was created, values before and after).
export function applyAiRun(
  doc: Y.Doc,
  runId: string,
  created: BoardObject[],
  changed: { id: string; fields: Fields }[] = [],
  origin: unknown = 'ai',
) {
  doc.transact(() => {
    const objects = objectsOf(doc);
    const before: Record<string, Record<string, unknown>> = {};
    const after: Record<string, Record<string, unknown>> = {};
    for (const c of changed) {
      const m = objects.get(c.id);
      if (!m) continue;
      before[c.id] = {};
      after[c.id] = {};
      for (const [k, v] of Object.entries(c.fields)) {
        before[c.id][k] = m.get(k) ?? null;
        after[c.id][k] = v;
        m.set(k, v);
      }
    }
    const createdFields: Record<string, Record<string, unknown>> = {};
    for (const o of created) {
      putObject(doc, o);
      const m = objects.get(o.id)!;
      createdFields[o.id] = {};
      for (const k of FIELDS) if (m.has(k)) createdFields[o.id][k] = m.get(k);
    }
    const run = new Y.Map<unknown>();
    run.set('created', createdFields);
    run.set('before', before);
    run.set('after', after);
    run.set('undone', false);
    runsOf(doc).set(runId, run);
  }, origin);
}

// Undo a whole run in one transaction, without losing anyone's later work:
// - an object the AI created is removed only if nobody changed it since and no other object points to it;
// - a field the AI changed is restored only if it still holds the AI's value.
// Returns null if the run does not exist or was already undone.
export function undoAiRun(doc: Y.Doc, runId: string, user: string, origin: unknown): AiUndoResult | null {
  const run = runsOf(doc).get(runId);
  if (!run || run.get('undone')) return null;
  const created = run.get('created') as Record<string, Record<string, unknown>>;
  const before = run.get('before') as Record<string, Record<string, unknown>>;
  const after = run.get('after') as Record<string, Record<string, unknown>>;
  const res: AiUndoResult = { removed: [], kept: [], restored: 0, skipped: 0 };
  doc.transact(() => {
    const objects = objectsOf(doc);
    const referenced = new Set<string>();
    objects.forEach((m, id) => {
      if (id in created) return;
      for (const k of ['fromId', 'toId', 'parentId']) {
        const v = m.get(k);
        if (typeof v === 'string') referenced.add(v);
      }
    });
    for (const [id, fields] of Object.entries(created)) {
      const m = objects.get(id);
      if (!m) continue;
      const untouched = Object.entries(fields).every(([k, v]) => m.get(k) === v);
      if (untouched && !referenced.has(id)) {
        objects.delete(id);
        res.removed.push(id);
      } else res.kept.push(id);
    }
    for (const [id, fields] of Object.entries(before)) {
      const m = objects.get(id);
      if (!m) continue;
      for (const [k, v] of Object.entries(fields)) {
        if (m.get(k) === after[id][k]) {
          m.set(k, v);
          res.restored++;
        } else res.skipped++;
      }
    }
    run.set('undone', true);
    run.set('undoneBy', user);
  }, origin);
  return res;
}
