import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { config, pool } from './config.js';
import net from 'node:net';
import { buildServer } from './server.js';
import * as decoding from 'lib0/decoding';
import { COMMENTS_CHANNEL, LISTENER_NAME, MSG_COMMENT } from './comments.js';
import { withTickets } from './test-tickets.js';

process.env.NODE_ENV = 'test';
config.revalidateMs = 150;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn: () => boolean | Promise<boolean>, label: string, ms = 15000) {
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

let srv = buildServer();
let base = '';
let wsBase = '';

async function start(listenPort = 0) {
  srv = buildServer();
  await srv.app.listen({ port: listenPort, host: '127.0.0.1' });
  const port = (srv.app.server.address() as { port: number }).port;
  base = `http://127.0.0.1:${port}`;
  wsBase = `ws://127.0.0.1:${port}/sync`;
}

async function api(method: string, url: string, token?: string, payload?: unknown) {
  const res = await fetch(base + url, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const clients: WebsocketProvider[] = [];

async function ticketFor(boardId: string, token: string) {
  const r = await api('POST', `/sync/${boardId}/ticket`, token);
  assert.equal(r.status, 200, 'ticket issued');
  return r.body.ticket as string;
}

async function connect(boardId: string, token: string) {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(wsBase, boardId, doc, {
    connect: false,
    WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    disableBc: true,
  });
  withTickets(provider, () => ticketFor(boardId, token));
  clients.push(provider);
  // Many connects at once each need a database connection. On a busy machine Postgres opens them
  // one at a time, a second or more each, so a cold pool can take longer than the usual wait.
  await waitFor(() => provider.synced, 'client sync', 60_000);
  return { doc, provider, objects: doc.getMap<Y.Map<unknown>>('objects') };
}

async function tryOpen(path: string, extraHeaders: Record<string, string> = {}) {
  const ws = new WebSocket(`${wsBase}${path}`, { headers: extraHeaders });
  const result = await new Promise<string>((resolve) => {
    ws.on('open', () => resolve('open'));
    ws.on('unexpected-response', (_q, res) => resolve(String(res.statusCode)));
    ws.on('error', () => resolve('error'));
  });
  ws.terminate();
  return result;
}
const addLocal = (c: { objects: Y.Map<Y.Map<unknown>> }, id: string, extra: Record<string, unknown> = {}) =>
  c.objects.set(id, new Y.Map(Object.entries({ type: 'sticky', x: 1, y: 2, w: 3, h: 4, text: 'hi', ...extra })));

before(() => start());
after(async () => {
  clients.forEach((c) => c.destroy());
  await srv.close();
  await pool.end();
});

describe('object test hooks', () => {
  test('create, list and patch; bad input is refused', async () => {
    const { boardId, users, owner } = await newBoard({ editor: 'editor' });
    const t = users.editor.token;
    const url = `/api/boards/${boardId}/objects`;

    const created = await api('POST', url, t, { type: 'sticky', x: 10, y: 20, w: 200, h: 100, text: 'hello' });
    assert.equal(created.status, 201);
    const id = created.body.id as string;

    const list = await api('GET', url, owner.token);
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.objects, [{ id, type: 'sticky', x: 10, y: 20, w: 200, h: 100, text: 'hello' }]);

    assert.equal((await api('PATCH', `${url}/${id}`, t, { x: 99, text: 'moved' })).status, 200);
    const after = (await api('GET', url, t)).body.objects[0];
    assert.deepEqual([after.x, after.y, after.text], [99, 20, 'moved']);
    assert.equal((await api('PATCH', `${url}/does-not-exist`, t, { x: 1 })).status, 404);

    for (const bad of [
      { type: 'hexagon', x: 1, y: 1 },
      { type: 'rect', x: 'a', y: 1 },
      { type: 'rect', x: 1, y: 1, text: 'x'.repeat(100_000) },
      { type: 'rect', x: 1, y: 1, w: -3 },
    ]) assert.equal((await api('POST', url, t, bad)).status, 400, JSON.stringify(bad).slice(0, 60));
    assert.equal((await api('PATCH', `${url}/${id}`, t, { w: -5 })).status, 400);
    assert.equal((await api('GET', url, t)).body.objects.length, 1);
  });

  test('401 without a token, 404 for a stranger, viewers and commenters cannot write', async () => {
    const { boardId, users } = await newBoard({ viewer: 'viewer', commenter: 'commenter', editor: 'editor' });
    const stranger = await newUser('stranger');
    const url = `/api/boards/${boardId}/objects`;
    const obj = (await api('POST', url, users.editor.token, { type: 'rect', x: 1, y: 1 })).body.id;
    const body = { type: 'rect', x: 5, y: 5 };

    assert.equal((await api('GET', url)).status, 401);
    assert.equal((await api('POST', url, undefined, body)).status, 401);
    assert.equal((await api('GET', url, stranger.token)).status, 404);
    assert.equal((await api('POST', url, stranger.token, body)).status, 404);
    for (const who of ['viewer', 'commenter']) {
      const t = users[who].token;
      assert.equal((await api('GET', url, t)).status, 200, `${who} can read`);
      assert.equal((await api('POST', url, t, body)).status, 403, `${who} POST`);
      assert.equal((await api('PATCH', `${url}/${obj}`, t, { x: 77 })).status, 403, `${who} PATCH`);
    }
    const o = (await api('GET', url, users.editor.token)).body.objects;
    assert.equal(o.length, 1);
    assert.equal(o[0].x, 1);
  });
});

describe('realtime sync', () => {
  test('12 browsers and many API calls at once all end with the same objects', async () => {
    const roles: Record<string, string> = {};
    for (let i = 0; i < 12; i++) roles[`e${i}`] = 'editor';
    const { boardId, users } = await newBoard(roles);
    const url = `/api/boards/${boardId}/objects`;
    const apiToken = users.e0.token;

    const shared = (await api('POST', url, apiToken, { type: 'sticky', x: 0, y: 0, text: 'start' })).body.id as string;
    const cs = await Promise.all(Object.values(users).map((u) => connect(boardId, u.token)));
    assert.equal(cs.length, 12);
    await waitFor(() => cs.every((c) => c.objects.has(shared)), 'shared object reaches every client');

    const perClient = 5;
    const apiCreates = 30;
    const ids = new Set<string>([shared]);
    await Promise.all([
      ...cs.map(async (c, i) => {
        for (let n = 0; n < perClient; n++) {
          const id = `c${i}-${n}`;
          ids.add(id);
          addLocal(c, id, { text: `from ${i}` });
          await sleep(Math.random() * 20);
        }
        // everyone edits the same field of the same object at the same time
        c.objects.get(shared)!.set('text', `client-${i}`);
      }),
      ...Array.from({ length: apiCreates }, async (_, n) => {
        const r = await api('POST', url, apiToken, { type: 'ellipse', x: n, y: n, w: 10, h: 10, text: `api ${n}` });
        assert.equal(r.status, 201);
        ids.add(r.body.id);
      }),
      ...Array.from({ length: 10 }, (_, n) => api('PATCH', `${url}/${shared}`, apiToken, { text: `api-${n}`, x: n })),
    ]);

    const expected = 1 + 12 * perClient + apiCreates;
    await waitFor(async () => {
      const got = (await api('GET', url, apiToken)).body.objects as { id: string }[];
      return got.length === expected && cs.every((c) => c.objects.size === expected);
    }, 'every client and the API see all objects');

    const server = (await api('GET', url, apiToken)).body.objects as Record<string, unknown>[];
    assert.deepEqual(new Set(server.map((o) => o.id)), ids);
    for (const c of cs) {
      assert.deepEqual(new Set(c.objects.keys()), ids);
      const a = c.objects.get(shared)!;
      const s = server.find((o) => o.id === shared)!;
      assert.equal(a.get('text'), s.text, 'concurrent edits of one field converge to one value');
      assert.equal(a.get('x'), s.x);
    }
  });

  test('viewers and commenters cannot edit through the connection; they still see live changes', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor', viewer: 'viewer', commenter: 'commenter' });
    const [e, v, cm] = await Promise.all([
      connect(boardId, users.editor.token),
      connect(boardId, users.viewer.token),
      connect(boardId, users.commenter.token),
    ]);
    addLocal(e, 'by-editor');
    await waitFor(() => v.objects.has('by-editor') && cm.objects.has('by-editor'), 'read-only clients see the live change');

    addLocal(v, 'by-viewer');
    addLocal(cm, 'by-commenter');
    v.objects.get('by-editor')!.set('x', 12345);
    await sleep(600);

    const o = (await api('GET', `/api/boards/${boardId}/objects`, users.editor.token)).body.objects;
    assert.deepEqual(o.map((x: { id: string }) => x.id), ['by-editor']);
    assert.equal(o[0].x, 1);
    assert.equal(e.objects.has('by-viewer') || e.objects.has('by-commenter'), false);
  });

  test('a role change reaches a board that is already open', async () => {
    const { boardId, users } = await newBoard({ guest: 'editor' });
    const g = await connect(boardId, users.guest.token);
    addLocal(g, 'before');
    await waitFor(async () => (await api('GET', `/api/boards/${boardId}/objects`, users.guest.token)).body.objects.length === 1, 'first edit saved');

    await pool.query(`update board_members set role = 'viewer' where board_id = $1 and user_id = $2`, [boardId, users.guest.id]);
    await sleep(600);
    addLocal(g, 'after-demotion');
    await sleep(600);
    const o = (await api('GET', `/api/boards/${boardId}/objects`, users.guest.token)).body.objects;
    assert.deepEqual(o.map((x: { id: string }) => x.id), ['before']);

    await pool.query(`delete from board_members where board_id = $1 and user_id = $2`, [boardId, users.guest.id]);
    await waitFor(async () => (await api('GET', `/api/boards/${boardId}/objects`, users.guest.token)).status === 404, 'removed user is refused');
    await waitFor(() => !g.provider.wsconnected || g.provider.ws?.readyState !== 1, 'removed user is disconnected', 5000);
  });

  test('connections without a valid ticket are refused', async () => {
    const { boardId, owner } = await newBoard();
    const stranger = await newUser('stranger');
    for (const q of ['', '?ticket=', '?ticket=garbage', `?ticket=${'x'.repeat(5000)}`]) {
      assert.equal(await tryOpen(`/${boardId}${q}`), '401', q.slice(0, 20));
    }
    // a stranger cannot get a ticket at all
    assert.equal((await api('POST', `/sync/${boardId}/ticket`, stranger.token)).status, 404);
    assert.equal((await api('POST', `/sync/${boardId}/ticket`)).status, 401);
    assert.equal((await api('POST', `/sync/not-a-uuid/ticket`, owner.token)).status, 400);
  });

  test('the login token is refused in the address, as a ticket, and as a header', async () => {
    const { boardId, owner } = await newBoard();
    assert.equal(await tryOpen(`/${boardId}?token=${owner.token}`), '401');
    assert.equal(await tryOpen(`/${boardId}?ticket=${owner.token}`), '401');
    assert.equal(await tryOpen(`/${boardId}?ticket=${owner.token}`, { authorization: `Bearer ${owner.token}` }), '401');
  });

  test('a ticket works once, only for its board, and only until it expires', async () => {
    const a = await newBoard();
    const b = await newBoard({ both: 'editor' });
    await pool.query(`insert into board_members values ($1, $2, 'viewer')`, [a.boardId, b.users.both.id]);
    const t = b.users.both.token;

    const once = await ticketFor(b.boardId, t);
    assert.equal(await tryOpen(`/${b.boardId}?ticket=${once}`), 'open');
    assert.equal(await tryOpen(`/${b.boardId}?ticket=${once}`), '401', 'used ticket');

    const wrong = await ticketFor(b.boardId, t);
    assert.equal(await tryOpen(`/${a.boardId}?ticket=${wrong}`), '401', 'ticket for another board');
    assert.equal(await tryOpen(`/${b.boardId}?ticket=${wrong}`), '401', 'a refused ticket is used up');

    const old = await ticketFor(b.boardId, t);
    await pool.query(`update sync_tickets set expires_at = now() - interval '1 second' where user_id = $1`, [b.users.both.id]);
    assert.equal(await tryOpen(`/${b.boardId}?ticket=${old}`), '401', 'expired ticket');

    // the role is read when connecting, not when the ticket was issued
    const late = await ticketFor(b.boardId, t);
    await pool.query(`delete from board_members where board_id = $1 and user_id = $2`, [b.boardId, b.users.both.id]);
    assert.equal(await tryOpen(`/${b.boardId}?ticket=${late}`), '404', 'removed after the ticket was issued');
  });

  test('live cursors: awareness is shared between clients', async () => {
    const { boardId, users } = await newBoard({ a: 'editor', b: 'viewer' });
    const a = await connect(boardId, users.a.token);
    const b = await connect(boardId, users.b.token);
    a.provider.awareness.setLocalStateField('user', { name: 'Ann', cursor: { x: 5, y: 6 } });
    await waitFor(() => [...b.provider.awareness.getStates().values()].some((s) => (s as any).user?.name === 'Ann'), 'cursor arrives');
    a.provider.destroy();
    await waitFor(() => ![...b.provider.awareness.getStates().values()].some((s) => (s as any).user?.name === 'Ann'), 'cursor disappears after disconnect');
  });
});

describe('hardening', () => {
  test('a refused WebSocket handshake does not keep the board in memory', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor' });
    const port = (srv.app.server.address() as { port: number }).port;
    for (let i = 0; i < 3; i++) {
      const ticket = await ticketFor(boardId, users.editor.token);
      const status = await new Promise<string>((resolve) => {
        const s = net.connect(port, '127.0.0.1', () => {
          s.write(
            `GET /sync/${boardId}?ticket=${ticket} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
              `Sec-WebSocket-Key: not-a-valid-key\r\nSec-WebSocket-Version: 13\r\n\r\n`,
          );
        });
        let got = '';
        s.on('data', (d) => (got += d.toString()));
        s.on('error', () => {});
        s.on('close', () => resolve(got.split('\r\n')[0]));
      });
      assert.match(status, /^HTTP\/1\.1 400/);
    }
    await sleep(100);
    const bd = await srv.manager.get(boardId);
    try {
      assert.equal(bd.refs, 1, 'only this check holds the board');
    } finally {
      srv.manager.release(bd);
    }
  });

  test('200 connections dropped while they are being set up do not stop the server', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor' });
    const port = (srv.app.server.address() as { port: number }).port;
    const tickets = await Promise.all(Array.from({ length: 200 }, () => ticketFor(boardId, users.editor.token)));
    await Promise.all(
      Array.from({ length: 200 }, (_, i) =>
        new Promise<void>((resolve) => {
          const s = net.connect(port, '127.0.0.1', () => {
            s.write(
              `GET /sync/${boardId}?ticket=${tickets[i]} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
                `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
            );
            setTimeout(() => s.resetAndDestroy(), i % 5);
          });
          s.on('error', () => {});
          s.on('close', () => resolve());
        }),
      ),
    );
    await sleep(500);
    assert.equal((await fetch(`${base}/sync/health`)).status, 200);
    const c = await connect(boardId, users.editor.token);
    addLocal(c, 'still-works');
    await waitFor(async () => (await api('GET', `/api/boards/${boardId}/objects`, users.editor.token)).body.objects.length === 1, 'edit saved after the storm');
  });

  test('lost database connections do not stop the server, and the next request works', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor' });
    const url = `/api/boards/${boardId}/objects`;
    // open several pool connections and remember exactly which backends are ours
    const pids = new Set<number>();
    await Promise.all(Array.from({ length: 5 }, async () => {
      const r = await pool.query('select pg_backend_pid() as pid, pg_sleep(0.2)');
      pids.add(r.rows[0].pid);
    }));
    const killer = new (await import('pg')).default.Client({ connectionString: config.databaseUrl });
    await killer.connect();
    await killer.query('select pg_terminate_backend(pid) from unnest($1::int[]) as pid', [[...pids]]);
    await killer.end();
    await sleep(300);
    assert.equal((await fetch(`${base}/sync/health`)).status, 200);
    // the first query may hit a dead connection; the pool must recover by itself
    let status = 0;
    for (let i = 0; i < 5 && status !== 201; i++) status = (await api('POST', url, users.editor.token, { type: 'rect', x: 1, y: 1 })).status;
    assert.equal(status, 201);
  });

  test('extra fields are ignored, and PATCH never changes id or type', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor' });
    const url = `/api/boards/${boardId}/objects`;
    const t = users.editor.token;
    const created = await api('POST', url, t, { type: 'rect', x: 1, y: 2, w: 3, h: 4, text: 'a', fill: '#fff', rotation: 30 });
    assert.equal(created.status, 201);
    const id = created.body.id as string;
    const whole = (await api('GET', url, t)).body.objects[0];
    assert.equal(whole.fill, undefined);
    const echoed = await api('PATCH', `${url}/${id}`, t, { ...whole, id: 'other', type: 'ellipse', x: 50, stroke: 'red' });
    assert.equal(echoed.status, 200);
    const o = (await api('GET', url, t)).body.objects;
    assert.equal(o.length, 1);
    assert.deepEqual([o[0].id, o[0].type, o[0].x], [id, 'rect', 50]);
    // the look of a shape is kept when the canvas can draw it
    assert.equal((await api('PATCH', `${url}/${id}`, t, { dash: 'dotted', opacity: 7 })).status, 200);
    const styled = (await api('GET', url, t)).body.objects[0];
    assert.deepEqual([styled.dash, styled.opacity], ['dotted', undefined]);
  });

  test('a connector may point up or left; other types may not have a negative size', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor' });
    const url = `/api/boards/${boardId}/objects`;
    const t = users.editor.token;
    const c = await api('POST', url, t, { type: 'connector', x: 100, y: 100, w: -40, h: -60 });
    assert.equal(c.status, 201);
    assert.equal((await api('PATCH', `${url}/${c.body.id}`, t, { w: -1, h: -2 })).status, 200);
    const o = (await api('GET', url, t)).body.objects[0];
    assert.deepEqual([o.w, o.h], [-1, -2]);
    assert.equal((await api('POST', url, t, { type: 'frame', x: 0, y: 0, w: -1, h: 5 })).status, 400);
    const r = await api('POST', url, t, { type: 'rect', x: 0, y: 0, w: 5, h: 5 });
    assert.equal((await api('PATCH', `${url}/${r.body.id}`, t, { h: -5 })).status, 400);
  });

  test('a board that is being dropped is saved first, and a new caller gets a fresh copy with every edit', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor' });
    const url = `/api/boards/${boardId}/objects`;
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) ids.push((await api('POST', url, users.editor.token, { type: 'rect', x: i, y: i })).body.id);
    const old = await srv.manager.get(boardId);
    srv.manager.release(old);
    const dropping = srv.manager.drop(boardId);
    const [fresh] = await Promise.all([srv.manager.get(boardId), dropping]);
    assert.notEqual(fresh, old);
    assert.equal(old.dead, true);
    assert.equal(fresh.dead, false);
    assert.deepEqual(new Set(fresh.doc.getMap('objects').keys()), new Set(ids));
    // edits made through the new copy are saved
    assert.equal((await api('POST', url, users.editor.token, { type: 'rect', x: 1, y: 1 })).status, 201);
    srv.manager.release(fresh);
    assert.equal((await api('GET', url, users.editor.token)).body.objects.length, 21);
  });
});

describe('persistence', () => {
  test('restarting the server keeps every confirmed edit', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor' });
    const url = `/api/boards/${boardId}/objects`;
    const t = users.editor.token;

    const c = await connect(boardId, t);
    addLocal(c, 'from-browser', { text: 'kept' });
    const ids: string[] = ['from-browser'];
    for (let i = 0; i < 20; i++) ids.push((await api('POST', url, t, { type: 'rect', x: i, y: i })).body.id);
    await api('PATCH', `${url}/${ids[1]}`, t, { text: 'patched' });
    await waitFor(async () => (await api('GET', url, t)).body.objects.length === 21, 'all saved');
    c.provider.destroy();

    await srv.close();
    await start();

    const got = (await api('GET', url, t)).body.objects as { id: string; text: string }[];
    assert.deepEqual(new Set(got.map((o) => o.id)), new Set(ids));
    assert.equal(got.find((o) => o.id === ids[1])!.text, 'patched');
    assert.equal(got.find((o) => o.id === 'from-browser')!.text, 'kept');
  });

  test('a client reconnects by itself with a new ticket after the server restarts', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor' });
    const url = `/api/boards/${boardId}/objects`;
    const t = users.editor.token;
    const c = await connect(boardId, t);
    addLocal(c, 'before-restart');
    await waitFor(async () => (await api('GET', url, t)).body.objects.length === 1, 'first edit saved');

    const port = (srv.app.server.address() as { port: number }).port;
    await srv.close();
    await waitFor(() => !c.provider.wsconnected, 'client sees the server go away', 5000);
    // made while offline, sent after the reconnect
    addLocal(c, 'while-offline');
    await sleep(300);
    await start(port);

    await waitFor(() => c.provider.synced, 'client reconnected by itself');
    await waitFor(async () => (await api('GET', url, t)).body.objects.length === 2, 'offline edit saved after reconnect');
    // every ticket the client fetched (first connect, failed tries while down, reconnect) was used up
    const { rows } = await pool.query(`select count(*)::int as n from sync_tickets where user_id = $1`, [users.editor.id]);
    assert.equal(rows[0].n, 0);
  });
});

describe('live comments', () => {
  type Ev = { type: string; comment?: any; commentId?: string; boardId?: string };
  // what the API does when it saves a comment: insert, then NOTIFY in the same transaction
  async function saveComment(boardId: string, authorId: string, body: string, mentions: string[] = []) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const { rows } = await client.query(
        `insert into comments (board_id, object_id, author_id, body) values ($1, 'shape:1', $2, $3) returning id`,
        [boardId, authorId, body],
      );
      for (const m of mentions) {
        await client.query('insert into notifications (user_id, board_id, comment_id) values ($1, $2, $3)', [m, boardId, rows[0].id]);
      }
      await client.query('select pg_notify($1, $2)', [COMMENTS_CHANNEL, JSON.stringify({ type: 'comment.created', boardId, commentId: rows[0].id })]);
      await client.query('commit');
      return rows[0].id as string;
    } finally {
      client.release();
    }
  }
  async function listen(boardId: string, token: string) {
    const c = await connect(boardId, token);
    const events: Ev[] = [];
    c.provider.messageHandlers[MSG_COMMENT] = (_enc, dec) => {
      events.push(JSON.parse(decoding.readVarString(dec)));
    };
    return { ...c, events };
  }

  test('a new comment reaches everyone who has the board open, and nobody else', async () => {
    const { boardId, users } = await newBoard({ viewer: 'viewer', commenter: 'commenter' });
    const other = await newBoard({ viewer: 'viewer' });
    const viewer = await listen(boardId, users.viewer.token);
    const commenter = await listen(boardId, users.commenter.token);
    const elsewhere = await listen(other.boardId, other.users.viewer.token);

    const id = await saveComment(boardId, users.commenter.id, 'hello @viewer', [users.viewer.id]);
    await waitFor(() => viewer.events.length === 1 && commenter.events.length === 1, 'comment delivered');
    const ev = viewer.events[0];
    assert.equal(ev.type, 'comment.created');
    assert.deepEqual(
      [ev.comment.id, ev.comment.boardId, ev.comment.objectId, ev.comment.body, ev.comment.author.id, ev.comment.deleted],
      [id, boardId, 'shape:1', 'hello @viewer', users.commenter.id, false],
    );
    assert.deepEqual(ev.comment.mentions, [{ userId: users.viewer.id, name: 'viewer' }]);
    assert.deepEqual(commenter.events, viewer.events);

    await pool.query(`update comments set deleted_at = now(), body = '' where id = $1`, [id]);
    await pool.query('select pg_notify($1, $2)', [COMMENTS_CHANNEL, JSON.stringify({ type: 'comment.deleted', boardId, commentId: id })]);
    await waitFor(() => viewer.events.length === 2, 'delete delivered');
    assert.deepEqual(viewer.events[1], { type: 'comment.deleted', boardId, commentId: id });

    await sleep(200);
    assert.equal(elsewhere.events.length, 0, 'another board hears nothing');
  });

  test('someone who has just lost access gets nothing, even before the role re-check closes them', async () => {
    const saved = config.revalidateMs;
    config.revalidateMs = 60_000;
    try {
      const { boardId, users } = await newBoard({ viewer: 'viewer', editor: 'editor' });
      const removed = await listen(boardId, users.viewer.token);
      const stays = await listen(boardId, users.editor.token);
      await pool.query('delete from board_members where board_id = $1 and user_id = $2', [boardId, users.viewer.id]);

      await saveComment(boardId, users.editor.id, 'secret');
      await waitFor(() => stays.events.length === 1, 'delivered to the editor');
      await sleep(200);
      assert.equal(removed.events.length, 0);
    } finally {
      config.revalidateMs = saved;
    }
  });

  test('bad events are ignored, and the listener comes back after its database connection is lost', async () => {
    const { boardId, users } = await newBoard({ viewer: 'viewer' });
    const viewer = await listen(boardId, users.viewer.token);
    for (const bad of ['not json', '{}', JSON.stringify({ type: 'comment.created', boardId, commentId: 'x' })]) {
      await pool.query('select pg_notify($1, $2)', [COMMENTS_CHANNEL, bad]);
    }
    const listeners = async () => (await pool.query(
      `select pid from pg_stat_activity where datname = current_database() and application_name = $1`, [LISTENER_NAME],
    )).rows.map((r) => r.pid as number);
    const before = await listeners();
    assert.equal(before.length, 1);
    await pool.query('select pg_terminate_backend(pid) from unnest($1::int[]) as pid', [before]);
    // the listener is back once a new connection has run LISTEN
    await waitFor(async () => (await listeners()).some((p) => !before.includes(p)), 'listener reconnected');
    await saveComment(boardId, users.viewer.id, 'after the restart');
    await waitFor(() => viewer.events.length === 1, 'delivered after reconnect');
    assert.equal(viewer.events[0].comment.body, 'after the restart');
  });
});

describe('AI results', () => {
  const secret = 'test-internal-secret';
  async function internal(method: string, url: string, payload?: unknown, key: string | null = secret) {
    const res = await fetch(base + url, {
      method,
      headers: { ...(key === null ? {} : { 'x-internal-secret': key }), 'content-type': 'application/json' },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
  const frameRun = (boardId: string, userId: string, runId = randomUUID()) => ({
    runId,
    boardId,
    userId,
    kind: 'summary',
    create: [
      { ref: 'f', type: 'frame', x: 0, y: 0, w: 300, h: 200, text: 'Board summary' },
      { ref: 't', type: 'text', x: 20, y: 60, w: 200, h: 40, text: 'All good', parentRef: 'f' },
    ],
    update: [],
  });

  test('internal routes need the shared secret and are off without one', async () => {
    const { boardId, owner } = await newBoard();
    const run = frameRun(boardId, owner.id);
    config.internalSecret = '';
    assert.equal((await internal('GET', `/internal/boards/${boardId}/objects`)).status, 404);
    config.internalSecret = secret;
    for (const key of [null, '', 'wrong', `${secret}x`]) {
      assert.equal((await internal('GET', `/internal/boards/${boardId}/objects`, undefined, key)).status, 404);
      assert.equal((await internal('POST', '/internal/ai/apply', run, key)).status, 404);
    }
    assert.equal((await internal('GET', `/internal/boards/${boardId}/objects`)).status, 200);
    assert.equal((await internal('POST', '/internal/ai/apply', { ...run, create: [{ ref: 'x', type: 'hexagon' }] })).status, 400);
    // a user token is not a secret
    assert.equal((await api('POST', '/internal/ai/apply', owner.token, run)).status, 404);
    assert.equal((await api('GET', `/api/boards/${boardId}/objects`, owner.token)).body.objects.length, 0);
  });

  test('a result arrives live for everyone, once, and a second editor undoes it', async () => {
    const { boardId, owner, users } = await newBoard({ editor: 'editor', viewer: 'viewer', commenter: 'commenter' });
    config.internalSecret = secret;
    const watcher = await connect(boardId, users.viewer.token);
    const run = frameRun(boardId, owner.id);

    const first = await internal('POST', '/internal/ai/apply', run);
    assert.equal(first.status, 200);
    assert.equal(first.body.status, 'applied');
    assert.equal((await internal('POST', '/internal/ai/apply', run)).body.status, 'duplicate');
    await waitFor(() => watcher.objects.size === 2, 'the viewer sees the result live');
    assert.equal((await api('GET', `/api/boards/${boardId}/objects`, owner.token)).body.objects.length, 2);

    const runs = await api('GET', `/api/boards/${boardId}/ai-runs`, users.viewer.token);
    assert.equal(runs.status, 200);
    assert.deepEqual(runs.body.runs.map((r: { id: string; createdCount: number; undone: boolean }) => [r.id, r.createdCount, r.undone]), [[run.runId, 2, false]]);

    const undo = `/api/boards/${boardId}/ai-runs/${run.runId}/undo`;
    assert.equal((await api('POST', undo, undefined, {})).status, 401);
    assert.equal((await api('POST', undo, users.viewer.token, {})).status, 403);
    assert.equal((await api('POST', undo, users.commenter.token, {})).status, 403);
    assert.equal((await api('POST', `/api/boards/${boardId}/ai-runs/${randomUUID()}/undo`, users.editor.token, {})).status, 404);
    assert.equal((await api('POST', `/api/boards/${boardId}/ai-runs/not-a-uuid/undo`, users.editor.token, {})).status, 404);
    const done = await api('POST', undo, users.editor.token, {});
    assert.equal(done.status, 200);
    assert.equal(done.body.removed.length, 2);
    await waitFor(() => watcher.objects.size === 0, 'the viewer sees the undo live');
    assert.equal((await api('POST', undo, owner.token, {})).status, 409);
    // applying the same run again after the undo does not bring it back
    assert.equal((await internal('POST', '/internal/ai/apply', run)).body.status, 'duplicate');
    assert.equal((await api('GET', `/api/boards/${boardId}/objects`, owner.token)).body.objects.length, 0);
  });

  test('a repeated apply answers only after the first one is saved', async () => {
    const { boardId, owner } = await newBoard();
    config.internalSecret = secret;
    assert.equal((await internal('GET', `/internal/boards/${boardId}/objects`)).status, 200, 'the board is loaded');
    const run = frameRun(boardId, owner.id);
    // hold every write to board_updates, like a slow database
    const lock = await pool.connect();
    try {
      await lock.query('begin');
      await lock.query('lock table board_updates in exclusive mode');
      const answered: string[] = [];
      const first = internal('POST', '/internal/ai/apply', run).then((r) => (answered.push('first'), r));
      await waitFor(
        async () => (await pool.query(`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like 'insert into board_updates%'`)).rowCount! > 0,
        'the first apply is waiting to save',
      );
      const second = internal('POST', '/internal/ai/apply', run).then((r) => (answered.push('second'), r));
      await sleep(400);
      assert.deepEqual(answered, [], 'nobody is told "done" before the result is saved');
      await lock.query('commit');
      const [a, b] = await Promise.all([first, second]);
      assert.deepEqual([a.status, a.body.status, b.status, b.body.status], [200, 'applied', 200, 'duplicate']);
      assert.deepEqual(b.body.ids, a.body.ids);
    } finally {
      await lock.query('rollback').catch(() => {});
      lock.release();
    }
  });

  test('a result for someone who can no longer edit is refused', async () => {
    const { boardId, users } = await newBoard({ commenter: 'commenter' });
    const stranger = await newUser('stranger');
    config.internalSecret = secret;
    assert.equal((await internal('POST', '/internal/ai/apply', frameRun(boardId, users.commenter.id))).status, 403);
    assert.equal((await internal('POST', '/internal/ai/apply', frameRun(boardId, stranger.id))).status, 403);
    assert.equal((await api('GET', `/api/boards/${boardId}/objects`, users.commenter.token)).body.objects.length, 0);
  });
});
