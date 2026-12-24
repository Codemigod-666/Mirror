import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { applyRun, undoRun, type ApplyBody } from './ai.js';

const objects = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('objects');
const json = (doc: Y.Doc) => objects(doc).toJSON() as Record<string, Record<string, unknown>>;
function add(doc: Y.Doc, id: string, f: Record<string, unknown>) {
  objects(doc).set(id, new Y.Map(Object.entries({ type: 'sticky', x: 0, y: 0, w: 100, h: 100, text: '', ...f })));
}
const body = (over: Partial<ApplyBody> = {}): ApplyBody => ({
  runId: randomUUID(),
  boardId: randomUUID(),
  userId: randomUUID(),
  kind: 'cluster',
  create: [],
  update: [],
  ...over,
});
function countUpdates(doc: Y.Doc, fn: () => void) {
  let n = 0;
  const on = () => n++;
  doc.on('update', on);
  fn();
  doc.off('update', on);
  return n;
}

// a frame with two notes moved inside it, like a cluster result
function clustered() {
  const doc = new Y.Doc();
  add(doc, 'a', { x: 1, y: 1, text: 'a' });
  add(doc, 'b', { x: 2, y: 2, text: 'b' });
  const b = body({
    create: [{ ref: 'f', type: 'frame', x: 500, y: 500, w: 400, h: 300, text: 'Theme' }],
    update: [
      { id: 'a', x: 540, y: 560, parentRef: 'f' },
      { id: 'b', x: 700, y: 560, parentRef: 'f' },
    ],
  });
  const r = applyRun(doc, b);
  assert.equal(r.status, 'applied');
  const frame = (r as { ids: Record<string, string> }).ids.f;
  return { doc, runId: b.runId, frame };
}

describe('applying an AI result', () => {
  test('creates and changes objects in one edit and records the run', () => {
    const doc = new Y.Doc();
    add(doc, 'a', { x: 1, y: 1 });
    let res!: ReturnType<typeof applyRun>;
    const b = body({
      kind: 'diagram',
      create: [
        { ref: 's1', type: 'rect', x: 0, y: 0, w: 10, h: 10, text: 'one' },
        { ref: 's2', type: 'ellipse', x: 50, y: 0, w: 10, h: 10, text: 'two' },
        { ref: 'l', type: 'connector', x: 10, y: 5, w: 40, h: 0, text: '', fromRef: 's1', toRef: 's2' },
      ],
      update: [{ id: 'a', x: 99 }],
    });
    assert.equal(countUpdates(doc, () => (res = applyRun(doc, b))), 1);
    assert.equal(res.status, 'applied');
    const ids = (res as { ids: Record<string, string> }).ids;
    const o = json(doc);
    assert.equal(Object.keys(o).length, 4);
    assert.deepEqual([o[ids.l].fromId, o[ids.l].toId], [ids.s1, ids.s2]);
    assert.equal(o.a.x, 99);
    const run = doc.getMap<any>('ai_runs').get(b.runId);
    assert.deepEqual(Object.keys(run.created).sort(), Object.values(ids).sort());
    assert.deepEqual(run.changed.a, { before: { x: 1 }, after: { x: 99 } });
  });

  test('the same run sent twice is applied once', () => {
    const doc = new Y.Doc();
    const b = body({ create: [{ ref: 'f', type: 'frame', x: 0, y: 0, w: 10, h: 10, text: 'x' }] });
    const first = applyRun(doc, b);
    assert.equal(first.status, 'applied');
    let second!: ReturnType<typeof applyRun>;
    assert.equal(countUpdates(doc, () => (second = applyRun(doc, b))), 0);
    assert.equal(second.status, 'duplicate');
    assert.deepEqual((second as { ids: unknown }).ids, (first as { ids: unknown }).ids, 'answers with the same ids');
    assert.equal(objects(doc).size, 1);
  });

  test('a result that does not fit the board changes nothing', () => {
    const doc = new Y.Doc();
    add(doc, 'a', {});
    const before = JSON.stringify(json(doc));
    for (const b of [
      body({ create: [{ ref: 'x', type: 'rect', x: 0, y: 0, w: 1, h: 1, text: '', parentRef: 'nope' }] }),
      body({ update: [{ id: 'deleted-meanwhile', x: 1 }] }),
      body({ create: [{ ref: 'x', type: 'rect', x: 0, y: 0, w: 1, h: 1, text: '' }, { ref: 'x', type: 'rect', x: 0, y: 0, w: 1, h: 1, text: '' }] }),
    ]) {
      assert.equal(countUpdates(doc, () => assert.equal(applyRun(doc, b).status, 'invalid')), 0);
    }
    assert.equal(JSON.stringify(json(doc)), before);
    assert.equal(doc.getMap('ai_runs').size, 0);
  });
});

describe('undoing an AI result', () => {
  test('removes what it created and puts back what it changed, in one edit', () => {
    const { doc, runId, frame } = clustered();
    let r!: ReturnType<typeof undoRun>;
    assert.equal(countUpdates(doc, () => (r = undoRun(doc, runId, 'someone-else'))), 1);
    assert.equal(r.status, 'undone');
    const o = json(doc);
    assert.equal(o[frame], undefined);
    assert.deepEqual([o.a.x, o.a.y, o.a.parentId], [1, 1, undefined]);
    assert.deepEqual([o.b.x, o.b.y, 'parentId' in o.b], [2, 2, false]);
    const run = doc.getMap<any>('ai_runs').get(runId);
    assert.deepEqual([run.undone, run.undoneBy], [true, 'someone-else']);
    assert.equal(undoRun(doc, runId, 'x').status, 'already');
    assert.equal(undoRun(doc, randomUUID(), 'x').status, 'missing');
  });

  test('an object a person edited since stays, and so does the frame it is in', () => {
    const { doc, runId, frame } = clustered();
    objects(doc).get('a')!.set('x', 777); // a person moved a note inside the AI frame
    objects(doc).get('b')!.set('text', 'edited'); // a field the AI did not change
    const r = undoRun(doc, runId, 'u');
    assert.equal(r.status, 'undone');
    const o = json(doc);
    assert.deepEqual([o.a.x, o.a.parentId], [777, frame], 'the moved note keeps its place');
    assert.ok(o[frame], 'the frame stays because a kept note is inside it');
    assert.deepEqual([o.b.x, o.b.text, o.b.parentId], [2, 'edited', undefined], 'the other note goes back, keeping the text edit');
  });

  test('an AI shape a person edited, or connected to, stays', () => {
    const doc = new Y.Doc();
    const b = body({
      kind: 'diagram',
      create: [
        { ref: 's1', type: 'rect', x: 0, y: 0, w: 10, h: 10, text: 'one' },
        { ref: 's2', type: 'rect', x: 50, y: 0, w: 10, h: 10, text: 'two' },
        { ref: 's3', type: 'rect', x: 90, y: 0, w: 10, h: 10, text: 'three' },
      ],
    });
    const ids = (applyRun(doc, b) as { ids: Record<string, string> }).ids;
    objects(doc).get(ids.s1)!.set('text', 'renamed');
    add(doc, 'mine', { type: 'connector', fromId: 'other', toId: ids.s2 });
    const r = undoRun(doc, b.runId, 'u') as { kept: string[]; removed: string[] };
    const o = json(doc);
    assert.equal(o[ids.s1].text, 'renamed');
    assert.ok(o[ids.s2]);
    assert.equal(o[ids.s3], undefined);
    assert.ok(o.mine);
    assert.deepEqual(new Set(r.kept), new Set([ids.s1, ids.s2]));
    assert.deepEqual(r.removed, [ids.s3]);
  });

  test('undo on one copy reaches another copy of the board', () => {
    const { doc, runId, frame } = clustered();
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    other.on('update', (u: Uint8Array) => Y.applyUpdate(doc, u));
    doc.on('update', (u: Uint8Array) => Y.applyUpdate(other, u));
    assert.equal(undoRun(other, runId, 'second-editor').status, 'undone');
    assert.equal(json(doc)[frame], undefined);
    assert.equal(undoRun(doc, runId, 'x').status, 'already');
  });
});
