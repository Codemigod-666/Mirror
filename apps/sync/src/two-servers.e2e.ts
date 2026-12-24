// Task 22: two sync servers linked by Redis. Each test runs servers A and B in this process (separate
// documents, separate Redis connections, the same Postgres), plus a third one in a child process for the
// "killed server" test. Redis is a real redis-server started here, so it can be stopped and started.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as decoding from 'lib0/decoding';
import { WebsocketProvider } from 'y-websocket';
import { config, pool } from './config.js';
import { buildServer } from './server.js';
import { withTickets } from './test-tickets.js';
import { COMMENTS_CHANNEL, MSG_COMMENT } from './comments.js';
import { findRedisServer, freePort, startRedis, type LocalRedis } from './redis-server.js';

process.env.NODE_ENV = 'test';
config.revalidateMs = 150;
const SECRET = 'two-servers-secret';
config.internalSecret = SECRET;

// CI sets REDIS_TESTS_REQUIRED=1, so a missing redis-server fails there instead of skipping
const required = process.env.REDIS_TESTS_REQUIRED === '1';
const bin = await findRedisServer(required);
if (!bin && required) throw new Error('REDIS_TESTS_REQUIRED=1 but no redis-server was found');
const skip = bin ? false : 'no redis-server found: run `npm run redis` once (Windows), or install redis-server';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn: () => boolean | Promise<boolean>, label: string, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(50);
  }
  assert.fail(`timed out waiting for: ${label}`);
}

const tokenFor = (id: string) => jwt.sign({ sub: id }, config.jwtSecret, { expiresIn: '1h' });
const uniq = () => randomBytes(5).toString('hex');

async function newUser(label: string) {
  const { rows } = await pool.query(
    `insert into users (email, name, password_hash) values ($1, $2, 'x') returning id`,
    [`${label}-${uniq()}@test.invalid`, label],
  );
  return { id: rows[0].id as string, token: tokenFor(rows[0].id) };
}

async function newBoard(roles: Record<string, string> = {}) {
  const owner = await newUser('owner');
  const ws = await pool.query(`insert into workspaces (name, owner_id) values ('t', $1) returning id`, [owner.id]);
  const b = await pool.query(`insert into boards (workspace_id, title, created_by) values ($1, 't', $2) returning id`, [ws.rows[0].id, owner.id]);
  const boardId = b.rows[0].id as string;
  await pool.query(`insert into board_members values ($1, $2, 'owner')`, [boardId, owner.id]);
  const users: Record<string, { id: string; token: string }> = {};
  for (const [name, role] of Object.entries(roles)) {
    users[name] = await newUser(name);
    await pool.query(`insert into board_members values ($1, $2, $3)`, [boardId, users[name].id, role]);
  }
  return { boardId, owner, users };
}

// a sync server as the tests see it: an address, plus the in-process handle when there is one
interface Node {
  name: string;
  base: string;
  srv?: ReturnType<typeof buildServer>;
}

async function startNode(name: string, redisUrl: string): Promise<Node> {
  const srv = buildServer({ redisUrl, name, catchUpMs: 300 });
  await srv.app.listen({ port: 0, host: '127.0.0.1' });
  const port = (srv.app.server.address() as { port: number }).port;
  return { name, base: `http://127.0.0.1:${port}`, srv };
}

async function call(node: Node, method: string, url: string, token?: string, payload?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(node.base + url, {
    method,
    headers: {
      ...headers,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, server: res.headers.get('x-sync-server') };
}

const internal = (node: Node, method: string, url: string, payload?: unknown) =>
  call(node, method, url, undefined, payload, { 'x-internal-secret': SECRET });

async function ticketFor(node: Node, boardId: string, token: string) {
  const r = await call(node, 'POST', `/sync/${boardId}/ticket`, token);
  assert.equal(r.status, 200, 'ticket issued');
  return r.body.ticket as string;
}

const clients: WebsocketProvider[] = [];

// a browser on `node`; pass `doc` to move an existing browser (with its unsent edits) to another server
async function connect(node: Node, boardId: string, token: string, doc = new Y.Doc(), ticketNode = node) {
  const provider = new WebsocketProvider(node.base.replace('http', 'ws') + '/sync', boardId, doc, {
    connect: false,
    WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    disableBc: true,
  });
  withTickets(provider, () => ticketFor(ticketNode, boardId, token));
  clients.push(provider);
  await waitFor(() => provider.synced, 'client sync', 60_000);
  return { doc, provider, objects: doc.getMap<Y.Map<unknown>>('objects') };
}
type Client = Awaited<ReturnType<typeof connect>>;

const addLocal = (c: Client, id: string, extra: Record<string, unknown> = {}) =>
  c.objects.set(id, new Y.Map(Object.entries({ type: 'sticky', x: 1, y: 2, w: 3, h: 4, text: 'hi', ...extra })));

const objectsOn = async (node: Node, boardId: string, token: string) =>
  (await call(node, 'GET', `/api/boards/${boardId}/objects`, token)).body.objects as { id: string; x: number; text: string }[];

// Every row is one edit saved once. An edit saved twice (by both servers) would be two equal rows.
async function assertSavedOnce(boardId: string) {
  const { rows } = await pool.query(
    'select count(*)::int as n, count(distinct md5(data))::int as d from board_updates where board_id = $1',
    [boardId],
  );
  assert.equal(rows[0].n, rows[0].d, 'no edit is stored twice');
}

let redis: LocalRedis;
let A: Node;
let B: Node;

describe('two sync servers linked by Redis', { skip }, () => {
  before(async () => {
    redis = await startRedis(bin!, await freePort());
    A = await startNode('sync-a', redis.url);
    B = await startNode('sync-b', redis.url);
    await waitFor(() => A.srv!.link!.status === 'up' && B.srv!.link!.status === 'up', 'both servers linked');
  });
  after(async () => {
    clients.forEach((c) => c.destroy());
    await A?.srv?.close();
    await B?.srv?.close();
    await redis?.kill();
    await pool.end();
  });

  test('each server says who it is and whether Redis is linked', async () => {
    const a = await call(A, 'GET', '/sync/health');
    const b = await call(B, 'GET', '/sync/health');
    assert.deepEqual(a.body, { status: 'ok', server: 'sync-a', redis: 'up' });
    assert.deepEqual(b.body, { status: 'ok', server: 'sync-b', redis: 'up' });
    assert.equal(a.server, 'sync-a');
    assert.equal(b.server, 'sync-b');
  });

  test('12 browsers split across both servers and 300 API calls to either one lose nothing', async () => {
    const roles: Record<string, string> = {};
    for (let i = 0; i < 12; i++) roles[`e${i}`] = 'editor';
    const { boardId, users } = await newBoard(roles);
    const t = users.e0.token;
    const url = `/api/boards/${boardId}/objects`;
    const shared = (await call(A, 'POST', url, t, { type: 'sticky', x: 0, y: 0, text: 'start' })).body.id as string;
    const received = B.srv!.link!.stats.received + A.srv!.link!.stats.received;

    const cs = await Promise.all(Object.values(users).map((u, i) => connect(i % 2 ? B : A, boardId, u.token)));
    await waitFor(() => cs.every((c) => c.objects.has(shared)), 'shared object reaches every client');

    const ids = new Set<string>([shared]);
    const perClient = 5;
    await Promise.all([
      ...cs.map(async (c, i) => {
        for (let n = 0; n < perClient; n++) {
          ids.add(`c${i}-${n}`);
          addLocal(c, `c${i}-${n}`, { text: `from ${i}` });
          await sleep(Math.random() * 20);
        }
        c.objects.get(shared)!.set('text', `client-${i}`);
      }),
      // 300 calls: 200 creates and 100 patches of one object, alternating between the servers
      ...Array.from({ length: 200 }, async (_, n) => {
        const r = await call(n % 2 ? B : A, 'POST', url, t, { type: 'ellipse', x: n, y: n, w: 10, h: 10, text: `api ${n}` });
        assert.equal(r.status, 201);
        ids.add(r.body.id);
      }),
      ...Array.from({ length: 100 }, async (_, n) => {
        const r = await call(n % 2 ? A : B, 'PATCH', `${url}/${shared}`, t, { text: `api-${n}`, x: n });
        assert.equal(r.status, 200);
      }),
    ]);

    const expected = 1 + 12 * perClient + 200;
    await waitFor(async () => {
      const [a, b] = await Promise.all([objectsOn(A, boardId, t), objectsOn(B, boardId, t)]);
      return a.length === expected && b.length === expected && cs.every((c) => c.objects.size === expected);
    }, 'both servers and every client see all objects');

    const fromA = await objectsOn(A, boardId, t);
    const fromB = await objectsOn(B, boardId, t);
    assert.deepEqual(new Set(fromA.map((o) => o.id)), ids);
    const byId = (l: { id: string }[]) => [...l].sort((x, y) => x.id.localeCompare(y.id));
    assert.deepEqual(byId(fromA), byId(fromB), 'both servers hold the same board');
    const s = fromA.find((o) => o.id === shared)!;
    for (const c of cs) {
      assert.deepEqual(new Set(c.objects.keys()), ids);
      assert.equal(c.objects.get(shared)!.get('text'), s.text, 'concurrent edits of one field converge everywhere');
    }
    assert.ok(A.srv!.link!.stats.received + B.srv!.link!.stats.received > received, 'edits travelled through Redis');
    await assertSavedOnce(boardId);
  });

  test('a write on one server is in a read on the other at once', async () => {
    const { boardId, owner } = await newBoard();
    const t = owner.token;
    const url = `/api/boards/${boardId}/objects`;
    // both servers have the board open, so the second answers from memory, not from a fresh load
    await objectsOn(A, boardId, t);
    await objectsOn(B, boardId, t);
    // Live messages are dropped here, as Redis may do, so the read itself must catch up from Postgres.
    const open = [await A.srv!.manager.get(boardId), await B.srv!.manager.get(boardId)];
    for (const bd of open) bd.onLinkMessage = () => {};
    try {
      for (let n = 0; n < 40; n++) {
        const [w, r] = n % 2 ? [A, B] : [B, A];
        const created = await call(w, 'POST', url, t, { type: 'rect', x: n, y: 0, w: 5, h: 5 });
        assert.equal(created.status, 201);
        assert.ok((await objectsOn(r, boardId, t)).some((o) => o.id === created.body.id), `create ${n} visible on ${r.name}`);
        // a PATCH on the other server finds the object at once, and the first server sees the change
        assert.equal((await call(r, 'PATCH', `${url}/${created.body.id}`, t, { text: `n${n}` })).status, 200);
        assert.equal((await objectsOn(w, boardId, t)).find((o) => o.id === created.body.id)?.text, `n${n}`);
      }
    } finally {
      for (const bd of open) delete (bd as { onLinkMessage?: unknown }).onLinkMessage;
      A.srv!.manager.release(open[0]);
      B.srv!.manager.release(open[1]);
    }
    await assertSavedOnce(boardId);
  });

  test('a ticket made on one server opens a connection on the other, once', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor' });
    const onB = await connect(B, boardId, users.editor.token, new Y.Doc(), A);
    addLocal(onB, 'via-b');
    await waitFor(async () => (await objectsOn(A, boardId, users.editor.token)).some((o) => o.id === 'via-b'), 'edit through B seen on A');

    const ticket = await ticketFor(A, boardId, users.editor.token);
    const open = (node: Node) =>
      new Promise<string>((resolve) => {
        const ws = new WebSocket(`${node.base.replace('http', 'ws')}/sync/${boardId}?ticket=${ticket}`);
        ws.on('open', () => (ws.terminate(), resolve('open')));
        ws.on('unexpected-response', (_q, res) => resolve(String(res.statusCode)));
        ws.on('error', () => resolve('error'));
      });
    assert.equal(await open(B), 'open');
    assert.equal(await open(A), '401', 'used on B, refused on A');
  });

  test('live cursors cross servers, and leave when the browser leaves', async () => {
    const { boardId, users } = await newBoard({ a: 'editor', b: 'viewer' });
    const a = await connect(A, boardId, users.a.token);
    const b = await connect(B, boardId, users.b.token);
    const sees = (c: Client, name: string) => [...c.provider.awareness.getStates().values()].some((s) => (s as any).user?.name === name);
    a.provider.awareness.setLocalStateField('user', { name: 'Ann', cursor: { x: 5, y: 6 } });
    b.provider.awareness.setLocalStateField('user', { name: 'Bob', cursor: { x: 1, y: 1 } });
    await waitFor(() => sees(b, 'Ann') && sees(a, 'Bob'), 'cursors cross both ways');
    // a browser that opens the board later on B still sees Ann, who is on A
    const late = await connect(B, boardId, users.b.token);
    await waitFor(() => sees(late, 'Ann'), 'existing cursors reach a new browser');
    a.provider.destroy();
    await waitFor(() => !sees(b, 'Ann') && !sees(late, 'Ann'), 'cursor disappears on the other server');
  });

  test('roles: a viewer on the other server cannot edit, and a removed user is closed on both', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor', guest: 'editor' });
    const e = await connect(A, boardId, users.editor.token);
    const g = await connect(B, boardId, users.guest.token);
    await pool.query(`update board_members set role = 'viewer' where board_id = $1 and user_id = $2`, [boardId, users.guest.id]);
    await sleep(600);
    addLocal(g, 'after-demotion');
    addLocal(e, 'by-editor');
    await waitFor(() => g.objects.has('by-editor'), 'the viewer still sees live edits from A');
    await sleep(500);
    assert.deepEqual((await objectsOn(A, boardId, users.editor.token)).map((o) => o.id), ['by-editor']);
    assert.equal(e.objects.has('after-demotion'), false);

    await pool.query(`delete from board_members where board_id = $1 and user_id = $2`, [boardId, users.guest.id]);
    await waitFor(() => g.provider.ws?.readyState !== 1, 'removed user is disconnected', 5000);
    assert.equal((await call(A, 'GET', `/api/boards/${boardId}/objects`, users.guest.token)).status, 404);
  });

  test('a new comment reaches browsers on both servers', async () => {
    const { boardId, users } = await newBoard({ v1: 'viewer', v2: 'viewer' });
    const listen = async (node: Node, token: string) => {
      const c = await connect(node, boardId, token);
      const events: { type: string; comment?: { body: string } }[] = [];
      c.provider.messageHandlers[MSG_COMMENT] = (_enc, dec) => {
        events.push(JSON.parse(decoding.readVarString(dec)));
      };
      return events;
    };
    const [onA, onB] = await Promise.all([listen(A, users.v1.token), listen(B, users.v2.token)]);
    const client = await pool.connect();
    try {
      await client.query('begin');
      const { rows } = await client.query(
        `insert into comments (board_id, object_id, author_id, body) values ($1, 'shape:1', $2, 'hello both') returning id`,
        [boardId, users.v1.id],
      );
      await client.query('select pg_notify($1, $2)', [COMMENTS_CHANNEL, JSON.stringify({ type: 'comment.created', boardId, commentId: rows[0].id })]);
      await client.query('commit');
    } finally {
      client.release();
    }
    await waitFor(() => onA.length === 1 && onB.length === 1, 'comment delivered on both servers');
    assert.equal(onA[0].comment?.body, 'hello both');
    assert.deepEqual(onA, onB);
  });

  test('an AI result sent to both servers at once is applied once, and undo works from either', async () => {
    const { boardId, owner, users } = await newBoard({ editor: 'editor', viewer: 'viewer' });
    const onA = await connect(A, boardId, users.viewer.token);
    const onB = await connect(B, boardId, users.viewer.token);
    const run = {
      runId: randomUUID(),
      boardId,
      userId: owner.id,
      kind: 'summary',
      create: [
        { ref: 'f', type: 'frame', x: 0, y: 0, w: 300, h: 200, text: 'Summary' },
        { ref: 't', type: 'text', x: 20, y: 60, w: 200, h: 40, text: 'All good', parentRef: 'f' },
      ],
      update: [],
    };
    const results = await Promise.all([A, B, A, B].map((n) => internal(n, 'POST', '/internal/ai/apply', run)));
    assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200]);
    assert.deepEqual(results.map((r) => r.body.status).sort(), ['applied', 'duplicate', 'duplicate', 'duplicate']);
    await waitFor(() => onA.objects.size === 2 && onB.objects.size === 2, 'the result reaches browsers on both servers');
    assert.equal((await objectsOn(A, boardId, owner.token)).length, 2);
    assert.equal((await objectsOn(B, boardId, owner.token)).length, 2);

    const undo = `/api/boards/${boardId}/ai-runs/${run.runId}/undo`;
    const undos = await Promise.all([call(B, 'POST', undo, users.editor.token, {}), call(A, 'POST', undo, owner.token, {})]);
    assert.deepEqual(undos.map((r) => r.status).sort(), [200, 409], 'one undo wins, the other is told it is done');
    await waitFor(() => onA.objects.size === 0 && onB.objects.size === 0, 'the undo reaches both servers');
    await assertSavedOnce(boardId);
  });

  test('compaction never runs on two servers at once, and a restore on one reaches the other', async () => {
    const { boardId, owner } = await newBoard();
    const t = owner.token;
    const url = `/api/boards/${boardId}/objects`;
    const watcher = await connect(A, boardId, t);
    for (let n = 0; n < 6; n++) await call(n % 2 ? A : B, 'POST', url, t, { type: 'rect', x: n, y: 0, id: `x${n}` });

    const a = await A.srv!.manager.get(boardId);
    const b = await B.srv!.manager.get(boardId);
    try {
      let aCommitted = 0;
      let bDone = 0;
      let second: Promise<{ id: string } | null> | null = null;
      const first = a.compactNow({
        beforeCommit: async () => {
          // B asks while A holds the lock; it must wait until A has committed
          second = b.compactNow().then((r) => ((bDone = Date.now()), r));
          await sleep(500);
          aCommitted = Date.now();
        },
      });
      const v1 = await first;
      const v2 = await second!;
      assert.ok(v1, 'A made a snapshot');
      assert.equal(v2, null, 'B found nothing left to compact');
      assert.ok(bDone >= aCommitted, 'B finished only after A committed');
    } finally {
      A.srv!.manager.release(a);
      B.srv!.manager.release(b);
    }
    const versions = (await call(B, 'GET', `/api/boards/${boardId}/versions`, t)).body.versions as { id: string; objectCount: number }[];
    assert.equal(versions.length, 1);
    assert.equal(versions[0].objectCount, 6);

    await call(A, 'POST', url, t, { type: 'sticky', x: 9, y: 9, text: 'later' });
    await waitFor(() => watcher.objects.size === 7, 'the later object is live');
    const restored = await call(B, 'POST', `/api/boards/${boardId}/versions/${versions[0].id}/restore`, t, {});
    assert.equal(restored.status, 200);
    await waitFor(() => watcher.objects.size === 6, 'the restore made on B reaches a browser on A');
    assert.equal((await objectsOn(A, boardId, t)).length, 6);
    await assertSavedOnce(boardId);
  });

  test('Redis stopped and started during edits: nothing stops, both servers agree, live linking returns', async () => {
    const { boardId, users } = await newBoard({ a: 'editor', b: 'editor' });
    const url = `/api/boards/${boardId}/objects`;
    const t = users.a.token;
    const ca = await connect(A, boardId, users.a.token);
    const cb = await connect(B, boardId, users.b.token);
    let stop = false;
    let made = 0;
    const ids = new Set<string>();
    // edits keep coming from browsers and the API on both servers the whole time
    const editing = (async () => {
      while (!stop) {
        const n = made++;
        addLocal(n % 2 ? ca : cb, `live-${n}`);
        ids.add(`live-${n}`);
        const r = await call(n % 2 ? B : A, 'POST', url, t, { type: 'rect', x: n, y: n });
        assert.equal(r.status, 201, 'the API keeps saving while Redis is down');
        ids.add(r.body.id);
        await sleep(30);
      }
    })();

    await sleep(500);
    await redis.kill();
    await waitFor(async () => (await call(A, 'GET', '/sync/health')).body.redis === 'down', 'A sees Redis down');
    assert.equal((await call(B, 'GET', '/sync/health')).body.status, 'ok');
    const madeWhenDown = made;
    // without Redis, browsers on the two servers still converge through Postgres (the catch-up)
    await waitFor(() => made > madeWhenDown + 10, 'edits continue');
    const mark = `down-${uniq()}`;
    addLocal(ca, mark);
    ids.add(mark);
    await waitFor(() => cb.objects.has(mark), 'an edit on A reaches a browser on B with Redis down');

    // a board first opened while Redis is down must also be linked live once Redis is back
    const late = await newBoard({ x: 'editor', y: 'editor' });
    const lateA = await connect(A, late.boardId, late.users.x.token);
    const lateB = await connect(B, late.boardId, late.users.y.token);

    redis = await startRedis(bin!, redis.port);
    await waitFor(() => A.srv!.link!.status === 'up' && B.srv!.link!.status === 'up', 'both servers relinked');
    await sleep(300);
    stop = true;
    await editing;

    await waitFor(async () => {
      const [a, b] = await Promise.all([objectsOn(A, boardId, t), objectsOn(B, boardId, t)]);
      return a.length === ids.size && b.length === ids.size && ca.objects.size === ids.size && cb.objects.size === ids.size;
    }, 'everything everywhere');
    assert.deepEqual(new Set((await objectsOn(B, boardId, t)).map((o) => o.id)), ids);

    // live linking is back: a new edit arrives through Redis, not only by the catch-up
    const before = B.srv!.link!.stats.received;
    addLocal(ca, 'after-restart');
    await waitFor(() => cb.objects.has('after-restart'), 'live edit after Redis is back');
    assert.ok(B.srv!.link!.stats.received > before, 'it came through Redis');
    await assertSavedOnce(boardId);

    const lateOnB = await B.srv!.manager.get(late.boardId);
    let viaRedis = 0;
    const onMessage = lateOnB.onLinkMessage.bind(lateOnB);
    lateOnB.onLinkMessage = (msg) => {
      viaRedis++;
      onMessage(msg);
    };
    try {
      addLocal(lateA, 'late-live');
      await waitFor(() => lateB.objects.has('late-live'), 'edit on the late board arrives');
      await waitFor(() => viaRedis > 0, 'the late board receives through Redis', 3000);
    } finally {
      delete (lateOnB as { onLinkMessage?: unknown }).onLinkMessage;
      B.srv!.manager.release(lateOnB);
    }
  });

  test('a server that is killed loses no confirmed edit; its browsers move to the other server', async () => {
    const port = await freePort();
    const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, NODE_ENV: 'test', SYNC_PORT: String(port), REDIS_URL: redis.url, SYNC_SERVER_NAME: 'sync-c', SYNC_CATCHUP_MS: '300' },
      stdio: 'ignore',
    });
    const exited = new Promise((r) => child.once('exit', r));
    try {
      const C: Node = { name: 'sync-c', base: `http://127.0.0.1:${port}` };
      await waitFor(async () => (await call(C, 'GET', '/sync/health').catch(() => null))?.body?.redis === 'up', 'server C up', 30_000);

      const { boardId, users } = await newBoard({ a: 'editor', b: 'editor', c: 'editor' });
      const url = `/api/boards/${boardId}/objects`;
      const t = users.a.token;
      const onC = [await connect(C, boardId, users.a.token), await connect(C, boardId, users.b.token)];
      const onB = await connect(B, boardId, users.c.token);
      const confirmed: string[] = [];
      for (let n = 0; n < 20; n++) {
        const r = await call(n % 2 ? C : B, 'POST', url, t, { type: 'rect', x: n, y: 0 });
        assert.equal(r.status, 201);
        confirmed.push(r.body.id);
      }
      onC.forEach((c, i) => addLocal(c, `c-before-${i}`));
      await waitFor(() => onB.objects.has('c-before-0') && onB.objects.has('c-before-1'), 'edits on C reach B');

      child.kill('SIGKILL');
      await exited;
      // edits made while the server is gone wait in the browser
      onC.forEach((c, i) => addLocal(c, `c-offline-${i}`));
      for (let n = 0; n < 10; n++) confirmed.push((await call(B, 'POST', url, t, { type: 'rect', x: n, y: 1 })).body.id);

      // the browsers of C come back through the other server (in production the proxy sends them there)
      const moved = await Promise.all(onC.map((c, i) => {
        c.provider.destroy();
        return connect(B, boardId, [users.a, users.b][i].token, c.doc);
      }));
      const want = new Set([...confirmed, 'c-before-0', 'c-before-1', 'c-offline-0', 'c-offline-1']);
      await waitFor(async () => {
        const got = await objectsOn(A, boardId, t);
        return got.length === want.size && [onB, ...moved].every((c) => c.objects.size === want.size);
      }, 'every confirmed and every offline edit is on the surviving servers');
      assert.deepEqual(new Set((await objectsOn(B, boardId, t)).map((o) => o.id)), want);
      await assertSavedOnce(boardId);
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
      await exited;
    }
  });
});
