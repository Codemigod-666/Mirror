import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
// the real sync server, so results go through the same internal call as on the live site
import { buildServer, pool as syncPool } from '../../sync/src/server.js';
import { config as syncConfig } from '../../sync/src/config.js';
import { withTickets } from '../../sync/src/test-tickets.js';
import { MockProvider, type AiProvider, type AiTask } from './provider.js';
import { MESSAGES, Worker, type WorkerOptions } from './worker.js';

process.env.NODE_ENV = 'test';
const SECRET = 'worker-test-secret';
syncConfig.internalSecret = SECRET;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const uniq = () => randomBytes(5).toString('hex');
const tokenFor = (id: string) => jwt.sign({ sub: id }, syncConfig.jwtSecret, { expiresIn: '1h' });

let srv: ReturnType<typeof buildServer>;
let base = '';
const clients: WebsocketProvider[] = [];
const workers: Worker[] = [];

before(async () => {
  srv = buildServer();
  await srv.app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(srv.app.server.address() as { port: number }).port}`;
});
after(async () => {
  workers.forEach((w) => w.kill());
  clients.forEach((c) => c.destroy());
  await srv.close();
  await syncPool.end();
  await pool.end();
});

async function waitFor(fn: () => boolean | Promise<boolean>, label: string, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(30);
  }
  assert.fail(`timed out waiting for: ${label}`);
}

async function newUser(label: string) {
  const { rows } = await pool.query(`insert into users (email, name, password_hash) values ($1, $2, 'x') returning id`, [
    `${label}-${uniq()}@test.invalid`,
    label,
  ]);
  return { id: rows[0].id as string, token: tokenFor(rows[0].id) };
}

async function newBoard() {
  const owner = await newUser('owner');
  const ws = await pool.query(`insert into workspaces (name, owner_id) values ('t', $1) returning id`, [owner.id]);
  const b = await pool.query(`insert into boards (workspace_id, title, created_by) values ($1, 't', $2) returning id`, [ws.rows[0].id, owner.id]);
  const boardId = b.rows[0].id as string;
  const users: Record<string, { id: string; token: string }> = { owner };
  for (const role of ['editor', 'editor2', 'viewer'] as const) {
    users[role] = await newUser(role);
    await pool.query(`insert into board_members values ($1, $2, $3)`, [boardId, users[role].id, role === 'editor2' ? 'editor' : role]);
  }
  await pool.query(`insert into board_members values ($1, $2, 'owner')`, [boardId, owner.id]);
  return { boardId, users };
}

async function api(method: string, url: string, token: string, payload?: unknown) {
  const res = await fetch(base + url, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
    ...(method === 'GET' ? { body: undefined } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

type Obj = { id: string; type: string; x: number; y: number; w: number; h: number; text: string; parentId?: string; fromId?: string; toId?: string };
const objectsOf = async (boardId: string, token: string) => (await api('GET', `/api/boards/${boardId}/objects`, token)).body.objects as Obj[];
const runsOf = async (boardId: string, token: string) => (await api('GET', `/api/boards/${boardId}/ai-runs`, token)).body.runs as { id: string }[];

async function addNote(boardId: string, token: string, x: number, y: number, text: string, type = 'sticky') {
  const r = await api('POST', `/api/boards/${boardId}/objects`, token, { type, x, y, w: 200, h: 150, text });
  assert.equal(r.status, 201);
  return r.body.id as string;
}

async function enqueue(boardId: string, userId: string, kind: string, input: unknown) {
  const { rows } = await pool.query(`insert into ai_jobs (board_id, user_id, kind, input) values ($1, $2, $3, $4) returning id`, [
    boardId,
    userId,
    kind,
    input,
  ]);
  return rows[0].id as string;
}
const jobRow = async (id: string) => (await pool.query('select * from ai_jobs where id = $1', [id])).rows[0];

function worker(opts: Partial<WorkerOptions> = {}) {
  const w = new Worker({
    pool,
    provider: new MockProvider(),
    syncUrl: base,
    internalSecret: SECRET,
    leaseMs: 5000,
    retryDelayMs: 0,
    maxAttempts: 3,
    timeoutMs: 5000,
    ...opts,
  });
  workers.push(w);
  return w;
}

// runs jobs until this one is finished (other jobs left in the database are run too, which is harmless)
async function finish(w: Worker, jobId: string) {
  for (let i = 0; i < 50; i++) {
    const j = await jobRow(jobId);
    if (j.status === 'done' || j.status === 'failed') return j;
    if (!(await w.runOnce())) await sleep(20);
  }
  assert.fail('job did not finish');
}

const inside = (o: Obj, f: Obj) => o.x >= f.x && o.y >= f.y && o.x + o.w <= f.x + f.w && o.y + o.h <= f.y + f.h;
const overlap = (a: Obj, b: Obj) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

async function watch(boardId: string, token: string) {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(`${base.replace('http', 'ws')}/sync`, boardId, doc, {
    connect: false,
    WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    disableBc: true,
  });
  withTickets(provider, async () => (await api('POST', `/sync/${boardId}/ticket`, token)).body.ticket as string);
  clients.push(provider);
  await waitFor(() => provider.synced, 'client sync');
  return doc.getMap<Y.Map<unknown>>('objects');
}

describe('the three AI features', () => {
  test('cluster: notes move into one frame per theme, live for others, while the person who asked is gone', async () => {
    const { boardId, users } = await newBoard();
    const t = users.editor.token;
    const bugs = [await addNote(boardId, t, 0, 0, 'Bug: login fails'), await addNote(boardId, t, 300, 0, 'bug in export')];
    const ideas = [await addNote(boardId, t, 0, 300, 'Idea: dark mode'), await addNote(boardId, t, 300, 300, 'idea: templates')];
    const untouched = await addNote(boardId, t, 900, 900, 'Bug: not selected');
    // the person who asked never connects; someone else watches live
    const live = await watch(boardId, users.viewer.token);

    const job = await enqueue(boardId, users.editor.id, 'cluster', { noteIds: [...bugs, ...ideas] });
    const done = await finish(worker(), job);
    assert.deepEqual([done.status, done.progress, done.stage, done.error], ['done', 100, 'done', null]);
    assert.deepEqual(done.result, { runId: job, created: 2, moved: 4 });

    const all = await objectsOf(boardId, t);
    const frames = all.filter((o) => o.type === 'frame');
    assert.deepEqual(frames.map((f) => f.text).sort(), ['Bug', 'Idea']);
    for (const [label, ids] of [['Bug', bugs], ['Idea', ideas]] as const) {
      const frame = frames.find((f) => f.text === label)!;
      for (const id of ids) {
        const note = all.find((o) => o.id === id)!;
        assert.equal(note.parentId, frame.id);
        assert.ok(inside(note, frame), `${note.text} is inside its frame`);
      }
    }
    assert.ok(!overlap(frames[0], frames[1]), 'frames do not overlap');
    assert.deepEqual(all.find((o) => o.id === untouched), { id: untouched, type: 'sticky', x: 900, y: 900, w: 200, h: 150, text: 'Bug: not selected' });
    await waitFor(() => [...live.values()].filter((o) => o.get('type') === 'frame').length === 2, 'the result arrives live');
    assert.deepEqual((await runsOf(boardId, t)).map((r) => r.id), [job]);
  });

  test('text to diagram: shapes and attached connectors, laid out without overlaps, next to existing work', async () => {
    const { boardId, users } = await newBoard();
    await addNote(boardId, users.editor.token, 0, 0, 'existing');
    const job = await enqueue(boardId, users.editor.id, 'diagram', { prompt: 'Browser -> API -> Database, API -> Cache' });
    assert.equal((await finish(worker(), job)).status, 'done');

    const all = await objectsOf(boardId, users.owner.token);
    const frame = all.find((o) => o.type === 'frame')!;
    assert.equal(frame.text, 'Browser -> API -> Database, API -> Cache');
    assert.ok(frame.x >= 200, 'placed to the right of existing work');
    const shapes = all.filter((o) => o.type === 'rect' || o.type === 'ellipse');
    assert.deepEqual(shapes.map((s) => `${s.text}:${s.type}`).sort(), ['API:rect', 'Browser:rect', 'Cache:ellipse', 'Database:ellipse']);
    const byText = (t: string) => shapes.find((s) => s.text === t)!.id;
    const links = all.filter((o) => o.type === 'connector').map((c) => `${c.fromId}>${c.toId}`).sort();
    assert.deepEqual(links, [`${byText('API')}>${byText('Cache')}`, `${byText('API')}>${byText('Database')}`, `${byText('Browser')}>${byText('API')}`].sort());
    for (const s of shapes) {
      assert.ok(inside(s, frame), `${s.text} is inside the frame`);
      assert.equal(s.parentId, frame.id);
      for (const other of shapes) if (other !== s) assert.ok(!overlap(s, other), `${s.text} and ${other.text} do not overlap`);
    }
  });

  test('summary: a frame with the summary and one sticky note per action item', async () => {
    const { boardId, users } = await newBoard();
    const t = users.editor.token;
    await addNote(boardId, t, 0, 0, 'TODO: write the tests');
    await addNote(boardId, t, 250, 0, 'Action - book the room');
    await addNote(boardId, t, 500, 0, 'nice weather');
    const job = await enqueue(boardId, users.editor.id, 'summary', {});
    assert.equal((await finish(worker(), job)).status, 'done');

    const all = await objectsOf(boardId, t);
    const frame = all.find((o) => o.type === 'frame')!;
    assert.equal(frame.text, 'Board summary');
    const text = all.find((o) => o.type === 'text')!;
    assert.match(text.text, /3 items\. 2 of them are action items/);
    const actions = all.filter((o) => o.parentId === frame.id && o.type === 'sticky');
    assert.deepEqual(actions.map((a) => a.text).sort(), ['book the room', 'write the tests']);
    for (const o of [text, ...actions]) assert.ok(inside(o, frame));
  });
});

describe('undo', () => {
  test('a second editor undoes a cluster in one step; notes go back where they were', async () => {
    const { boardId, users } = await newBoard();
    const t = users.editor.token;
    const ids = [await addNote(boardId, t, 10, 20, 'Bug one'), await addNote(boardId, t, 400, 20, 'Idea two'), await addNote(boardId, t, 10, 500, 'Bug three')];
    const before = await objectsOf(boardId, t);
    const live = await watch(boardId, users.viewer.token);
    const job = await enqueue(boardId, users.editor.id, 'cluster', { noteIds: ids });
    assert.equal((await finish(worker(), job)).status, 'done');
    await waitFor(() => live.size === 5, 'result arrives');

    const undo = await api('POST', `/api/boards/${boardId}/ai-runs/${job}/undo`, users.editor2.token);
    assert.equal(undo.status, 200);
    assert.deepEqual([undo.body.removed.length, undo.body.restored.length, undo.body.kept], [2, 3, []]);
    const sort = (a: Obj[]) => [...a].sort((x, y) => x.id.localeCompare(y.id));
    assert.deepEqual(sort(await objectsOf(boardId, t)), sort(before));
    await waitFor(() => live.size === 3, 'undo arrives live');
    assert.equal((await api('POST', `/api/boards/${boardId}/ai-runs/${job}/undo`, users.owner.token)).status, 409);
    assert.equal((await api('POST', `/api/boards/${boardId}/ai-runs/${job}/undo`, users.viewer.token)).status, 403);
  });

  test('objects a person edited after the AI stay; the rest of the result is removed', async () => {
    const { boardId, users } = await newBoard();
    const job = await enqueue(boardId, users.editor.id, 'diagram', { prompt: 'Web -> Queue -> Worker -> Store' });
    assert.equal((await finish(worker(), job)).status, 'done');
    const t = users.editor2.token;
    const result = await objectsOf(boardId, t);
    const shape = (text: string) => result.find((o) => o.text === text)!;
    // one shape renamed by a person, one connected to the person's own note
    assert.equal((await api('PATCH', `/api/boards/${boardId}/objects/${shape('Queue').id}`, t, { text: 'Kafka queue' })).status, 200);
    const mine = await addNote(boardId, t, -500, -500, 'my note');
    const myLink = await api('POST', `/api/boards/${boardId}/objects`, t, { type: 'connector', x: 0, y: 0, w: 10, h: 10, fromId: mine, toId: shape('Store').id });
    assert.equal(myLink.status, 201);

    const undo = await api('POST', `/api/boards/${boardId}/ai-runs/${job}/undo`, t);
    assert.equal(undo.status, 200);
    const left = await objectsOf(boardId, t);
    const texts = left.map((o) => o.text).sort();
    // the frame stays too, because the kept shapes are inside it
    assert.deepEqual(texts, ['', 'Kafka queue', 'Store', 'Web -> Queue -> Worker -> Store', 'my note'].sort());
    assert.ok(left.some((o) => o.id === myLink.body.id), "the person's connector stays");
    assert.equal(undo.body.kept.length, 3);
  });
});

describe('failures', () => {
  test('a reply that fails the checks is tried again, then the job fails with a clear message and the board is unchanged', async () => {
    const { boardId, users } = await newBoard();
    const t = users.editor.token;
    const ids = [await addNote(boardId, t, 0, 0, 'Alpha'), await addNote(boardId, t, 300, 0, 'Beta')];
    const before = await objectsOf(boardId, t);
    const replies: unknown[] = [
      { groups: 'not a list' },
      { groups: [{ label: 'Stolen', noteIds: [ids[0], 'a-note-that-was-not-selected'] }] },
      { groups: [{ label: 'Twice', noteIds: [ids[0]] }, { label: 'Again', noteIds: [ids[0]] }] },
    ];
    let calls = 0;
    const bad: AiProvider = { name: 'bad', run: async () => replies[calls++] };
    const job = await enqueue(boardId, users.editor.id, 'cluster', { noteIds: ids });
    const done = await finish(worker({ provider: bad }), job);
    assert.deepEqual([done.status, done.attempts, done.error], ['failed', 3, MESSAGES.badReply]);
    assert.equal(calls, 3);
    assert.deepEqual(await objectsOf(boardId, t), before);
    assert.deepEqual(await runsOf(boardId, t), []);
  });

  test('an AI that errors or times out ends as failed with a message; a later good answer still works', async () => {
    const { boardId, users } = await newBoard();
    await addNote(boardId, users.editor.token, 0, 0, 'todo: something');
    let calls = 0;
    const flaky: AiProvider = {
      name: 'flaky',
      run: async (task: AiTask, signal: AbortSignal) => {
        calls++;
        if (calls === 1) throw new Error('503 from provider');
        if (calls === 2) return await new Promise((_r, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
        return new MockProvider().run(task);
      },
    };
    const w = worker({ provider: flaky, timeoutMs: 200 });
    const job = await enqueue(boardId, users.editor.id, 'summary', {});
    const done = await finish(w, job);
    assert.deepEqual([done.status, done.attempts], ['done', 3]);

    const failing: AiProvider = { name: 'down', run: async () => { throw new Error('provider down'); } };
    const job2 = await enqueue(boardId, users.editor.id, 'summary', {});
    const failed = await finish(worker({ provider: failing }), job2);
    assert.deepEqual([failed.status, failed.error, failed.stage], ['failed', MESSAGES.noAnswer, 'failed']);
    assert.equal((await runsOf(boardId, users.editor.token)).length, 1);
  });

  test('if the person who asked lost edit rights, nothing is added', async () => {
    const { boardId, users } = await newBoard();
    const job = await enqueue(boardId, users.editor.id, 'diagram', { prompt: 'A -> B' });
    await pool.query(`update board_members set role = 'viewer' where board_id = $1 and user_id = $2`, [boardId, users.editor.id]);
    const done = await finish(worker(), job);
    assert.equal(done.status, 'failed');
    assert.match(done.error, /no longer edit/);
    assert.equal(done.attempts, 1, 'not retried');
    assert.deepEqual(await objectsOf(boardId, users.owner.token), []);
  });

  test('a cluster whose notes were deleted fails without retrying', async () => {
    const { boardId, users } = await newBoard();
    const job = await enqueue(boardId, users.editor.id, 'cluster', { noteIds: ['gone-1', 'gone-2'] });
    const done = await finish(worker(), job);
    assert.deepEqual([done.status, done.attempts], ['failed', 1]);
    assert.match(done.error, /at least two sticky notes/);
  });
});

describe('worker restarts', () => {
  test('stopped after applying but before saying so: the next worker finishes the job and the result is there once', async () => {
    const { boardId, users } = await newBoard();
    const job = await enqueue(boardId, users.editor.id, 'diagram', { prompt: 'One -> Two' });
    const first: Worker = worker({
      leaseMs: 300,
      onStep: (j, step) => {
        if (j.id === job && step === 'applied') first.kill();
      },
    });
    await first.runOnce();
    const half = await jobRow(job);
    assert.deepEqual([half.status, half.attempts], ['running', 1], 'the crashed worker left the job running');
    assert.equal((await objectsOf(boardId, users.owner.token)).length, 4, 'the result was already applied');

    const second = worker({ leaseMs: 300 });
    await second.runOnce();
    assert.equal((await jobRow(job)).status, 'running', 'nobody takes the job while the lease holds');
    await sleep(350);
    const done = await finish(second, job);
    assert.deepEqual([done.status, done.attempts, done.progress], ['done', 2, 100]);
    assert.equal(done.result.created, 4, 'the repeated apply still reports what the run created');
    assert.equal((await objectsOf(boardId, users.owner.token)).length, 4, 'applied once, not twice');
    assert.equal((await runsOf(boardId, users.owner.token)).length, 1);
  });

  test('stopped while waiting for the AI: the job is picked up again after the lease and finished once', async () => {
    const { boardId, users } = await newBoard();
    const job = await enqueue(boardId, users.editor.id, 'diagram', { prompt: 'X -> Y -> Z' });
    let asked!: () => void;
    const askedP = new Promise<void>((r) => (asked = r));
    const hangs: AiProvider = { name: 'hangs', run: () => (asked(), new Promise(() => {})) };
    const first = worker({ provider: hangs, leaseMs: 300 });
    const running = first.runOnce();
    await askedP;
    assert.equal((await jobRow(job)).stage, 'asking the AI');
    first.kill();
    await running;
    assert.equal((await jobRow(job)).status, 'running');

    await sleep(350);
    const done = await finish(worker({ leaseMs: 300 }), job);
    assert.deepEqual([done.status, done.attempts], ['done', 2]);
    assert.equal((await objectsOf(boardId, users.owner.token)).filter((o) => o.type !== 'frame').length, 5);
  });

  test('a slow AI call keeps its lease, so a second worker does not run the same job', async () => {
    const { boardId, users } = await newBoard();
    const job = await enqueue(boardId, users.editor.id, 'diagram', { prompt: 'P -> Q' });
    let calls = 0;
    let asked!: () => void;
    const askedP = new Promise<void>((r) => (asked = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: AiProvider = { name: 'slow', run: async (task) => (calls++, asked(), await gate, new MockProvider().run(task)) };
    const a = worker({ provider: slow, leaseMs: 300 });
    const b = worker({ provider: slow, leaseMs: 300 });
    const runA = a.runOnce();
    await askedP;
    await sleep(700); // more than twice the lease; the heartbeat must have renewed it
    assert.equal(await b.runOnce(), false, 'the second worker finds nothing to do');
    release();
    await runA;
    const done = await jobRow(job);
    assert.deepEqual([done.status, done.attempts, calls], ['done', 1, 1]);
  });

  test('a worker that lost its lease just before applying does not touch the board', async () => {
    const { boardId, users } = await newBoard();
    const job = await enqueue(boardId, users.editor.id, 'diagram', { prompt: 'L -> M' });
    const takeOver = () =>
      pool.query(`update ai_jobs set attempts = attempts + 1, locked_until = now() + interval '1 minute' where id = $1`, [job]);
    const w = worker({
      leaseMs: 150,
      onStep: async (j, step) => {
        if (j.id !== job || step !== 'adding it to the board') return;
        // another worker takes the job here; the next heartbeat must notice before the apply
        await takeOver();
        await sleep(1500);
      },
    });
    await w.runOnce();
    assert.equal((await objectsOf(boardId, users.owner.token)).length, 0, 'nothing was applied');
    const row = await jobRow(job);
    assert.deepEqual([row.status, row.attempts, row.stage], ['running', 2, 'adding it to the board'], 'the job was left to its new owner');
    await pool.query('delete from ai_jobs where id = $1', [job]);
  });

  test('a lost lease stops the AI call', async () => {
    const { boardId, users } = await newBoard();
    const job = await enqueue(boardId, users.editor.id, 'diagram', { prompt: 'N -> O' });
    let asked!: () => void;
    const askedP = new Promise<void>((r) => (asked = r));
    const seen: { signal?: AbortSignal } = {};
    const hangs: AiProvider = {
      name: 'hangs',
      run: (_task, signal) => {
        seen.signal = signal;
        asked();
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
      },
    };
    // a long AI timeout, so only the lost lease can stop the call
    const w = worker({ provider: hangs, leaseMs: 150, timeoutMs: 60_000 });
    const running = w.runOnce();
    await askedP;
    await pool.query(`update ai_jobs set attempts = attempts + 1, locked_until = now() + interval '1 minute' where id = $1`, [job]);
    const ended = await Promise.race([running.then(() => true), sleep(5000).then(() => false)]);
    assert.equal(ended, true, 'the worker stopped soon after losing the lease');
    assert.equal(seen.signal?.aborted, true);
    assert.equal((await objectsOf(boardId, users.owner.token)).length, 0);
    const row = await jobRow(job);
    assert.deepEqual([row.status, row.attempts, row.error], ['running', 2, null]);
    await pool.query('delete from ai_jobs where id = $1', [job]);
  });

  test('a job that keeps stopping its worker ends as failed', async () => {
    const { boardId, users } = await newBoard();
    const job = await enqueue(boardId, users.editor.id, 'summary', {});
    await pool.query(`update ai_jobs set status = 'running', attempts = 3, locked_until = now() - interval '1 second' where id = $1`, [job]);
    const done = await finish(worker(), job);
    assert.deepEqual([done.status, done.error], ['failed', MESSAGES.tooManyStops]);
  });
});

describe('critique my design', () => {
  const commentsOf = async (boardId: string) =>
    (await pool.query('select object_id, author_id, body, by_ai, ai_job_id from comments where board_id = $1 order by created_at', [boardId])).rows;

  test('comments land on the right shapes, marked as AI, and the board itself does not change', async () => {
    const { boardId, users } = await newBoard();
    const t = users.editor.token;
    await addNote(boardId, t, 0, 0, 'Web app', 'rect');
    const store = await addNote(boardId, t, 400, 0, 'Database', 'ellipse');
    const before = await objectsOf(boardId, t);
    const job = await enqueue(boardId, users.editor.id, 'critique', {});
    const done = await finish(worker(), job);
    assert.deepEqual([done.status, done.result], ['done', { comments: 1 }]);
    const [c, ...more] = await commentsOf(boardId);
    assert.equal(more.length, 0);
    assert.deepEqual([c.object_id, c.author_id, c.by_ai, c.ai_job_id], [store, users.editor.id, true, job]);
    assert.match(c.body, /Database/);
    assert.deepEqual(await objectsOf(boardId, t), before);
  });

  test('the AI gets shapes and arrows under short ids; an answer about an unknown shape is refused', async () => {
    const { boardId, users } = await newBoard();
    const t = users.editor.token;
    const a = await addNote(boardId, t, 0, 0, 'Client', 'rect');
    const b = await addNote(boardId, t, 400, 0, 'Server', 'rect');
    await api('POST', `/api/boards/${boardId}/objects`, t, { type: 'connector', x: 200, y: 50, w: 200, h: 0, text: 'asks', fromId: a, toId: b });
    let seen: AiTask | undefined;
    const provider: AiProvider = { name: 'odd', run: async (task) => ((seen = task), { comments: [{ id: 's99', comment: 'x' }] }) };
    const job = await finish(worker({ provider }), await enqueue(boardId, users.editor.id, 'critique', {}));
    assert.ok(seen?.kind === 'critique');
    const id = (text: string) => (seen as { items: { id: string; text: string }[] }).items.find((i) => i.text === text)!.id;
    assert.deepEqual(seen.links, [{ from: id('Client'), to: id('Server'), text: 'asks' }]);
    assert.deepEqual([job.status, job.error], ['failed', MESSAGES.badReply]);
    assert.deepEqual(await commentsOf(boardId), []);
  });

  test('an empty board, and a person who lost access meanwhile, get a message and no comments', async () => {
    const empty = await newBoard();
    assert.match((await finish(worker(), await enqueue(empty.boardId, empty.users.editor.id, 'critique', {}))).error, /no shapes with text/);
    const { boardId, users } = await newBoard();
    await addNote(boardId, users.owner.token, 0, 0, 'Database', 'rect');
    const job = await finish(worker(), await enqueue(boardId, users.viewer.id, 'critique', {}));
    assert.equal(job.status, 'failed');
    assert.match(job.error, /no longer edit/);
    assert.deepEqual(await commentsOf(boardId), []);
  });

  test('a worker that stops just before saving is replaced, and the comments appear once', async () => {
    const { boardId, users } = await newBoard();
    await addNote(boardId, users.owner.token, 0, 0, 'Database', 'rect');
    const id = await enqueue(boardId, users.editor.id, 'critique', {});
    const first: Worker = worker({ leaseMs: 100, onStep: (j, step) => { if (j.id === id && step === 'adding the comments') first.kill(); } });
    for (let i = 0; i < 50 && (await jobRow(id)).status === 'queued'; i++) await first.runOnce();
    assert.equal((await jobRow(id)).status, 'running');
    await sleep(150);
    assert.equal((await finish(worker(), id)).status, 'done');
    assert.equal((await commentsOf(boardId)).length, 1);
  });
});
