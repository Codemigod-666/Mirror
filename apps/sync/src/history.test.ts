import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { config, pool } from './config.js';
import { buildServer } from './server.js';
import { withTickets } from './test-tickets.js';
import { compact, historyConfig, loadState } from './history.js';
import { listObjects } from './objects.js';

process.env.NODE_ENV = 'test';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn: () => boolean | Promise<boolean>, label: string, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(50);
  }
  assert.fail(`timed out waiting for: ${label}`);
}

const uniq = () => randomBytes(5).toString('hex');
async function newUser(label: string) {
  const { rows } = await pool.query(
    `insert into users (email, name, password_hash) values ($1, $2, 'x') returning id`,
    [`${label}-${uniq()}@test.invalid`, label],
  );
  return { id: rows[0].id as string, token: jwt.sign({ sub: rows[0].id }, config.jwtSecret, { expiresIn: '1h' }) };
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
async function start() {
  srv = buildServer();
  await srv.app.listen({ port: 0, host: '127.0.0.1' });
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
async function connect(boardId: string, token: string) {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(wsBase, boardId, doc, {
    connect: false,
    WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    disableBc: true,
  });
  clients.push(provider);
  withTickets(provider, async () => {
    const r = await api('POST', `/sync/${boardId}/ticket`, token);
    assert.equal(r.status, 200, 'ticket issued');
    return r.body.ticket as string;
  });
  await waitFor(() => provider.synced, 'client sync');
  return { doc, provider, objects: doc.getMap<Y.Map<unknown>>('objects') };
}
const addLocal = (c: { objects: Y.Map<Y.Map<unknown>> }, id: string, extra: Record<string, unknown> = {}) =>
  c.objects.set(id, new Y.Map(Object.entries({ type: 'sticky', x: 1, y: 2, w: 3, h: 4, text: 'hi', ...extra })));

// a stable view of a document's objects, for comparing two copies
const view = (doc: Y.Doc) => JSON.stringify(listObjects(doc).sort((a, b) => a.id.localeCompare(b.id)));
async function stored(boardId: string) {
  const { snapshot, updates } = await loadState(boardId);
  const doc = new Y.Doc();
  if (snapshot) Y.applyUpdate(doc, snapshot);
  for (const u of updates) Y.applyUpdate(doc, u);
  return doc;
}
const count = async (table: string, boardId: string) =>
  Number((await pool.query(`select count(*)::int as n from ${table} where board_id = $1`, [boardId])).rows[0].n);

before(start);
after(async () => {
  clients.forEach((c) => c.destroy());
  await srv.close();
  await pool.end();
});

describe('compaction', () => {
  test('the newest snapshot is chosen by number, not as text (9 comes before 10)', async () => {
    const { boardId } = await newBoard({ editor: 'editor' });
    const top = Number((await pool.query('select coalesce(max(id), 0) as id from board_snapshots')).rows[0].id);
    const ten = 10 ** String(top + 1).length; // the next number with one more digit
    for (const [id, text] of [[ten - 1, 'old'], [ten, 'new']] as const) {
      const doc = new Y.Doc();
      doc.getMap('objects').set(text, new Y.Map());
      await pool.query('insert into board_snapshots (id, board_id, data, object_count, edited_at) values ($1, $2, $3, 1, now())', [id, boardId, Y.encodeStateAsUpdate(doc)]);
    }
    const { snapshot } = await loadState(boardId);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, snapshot!);
    assert.deepEqual([...doc.getMap('objects').keys()], ['new']);
    await pool.query('delete from board_snapshots where board_id = $1', [boardId]);
  });

  test('compaction while two browsers and the API edit loses nothing, also after a restart', async () => {
    const every = historyConfig.compactEvery;
    historyConfig.compactEvery = 15;
    try {
      const { boardId, users } = await newBoard({ a: 'editor', b: 'editor' });
      const url = `/api/boards/${boardId}/objects`;
      const [a, b] = await Promise.all([connect(boardId, users.a.token), connect(boardId, users.b.token)]);
      addLocal(a, 'shared', { text: 'start' });
      await waitFor(() => b.objects.has('shared'), 'first object arrives');

      let editing = true;
      let compactions = 0;
      // a second compactor (for example another sync server) runs at the same time as the automatic one
      const compactor = (async () => {
        while (editing) {
          if (await compact(boardId)) compactions++;
          await sleep(5);
        }
      })();
      await Promise.all([
        ...[a, b].map(async (c, i) => {
          for (let n = 0; n < 120; n++) {
            addLocal(c, `c${i}-${n}`, { x: n });
            if (n % 3 === 0) c.objects.get('shared')!.set('text', `c${i}-${n}`);
            if (n % 10 === 9) c.objects.delete(`c${i}-${n - 5}`);
            await sleep(Math.random() * 4);
          }
        }),
        (async () => {
          for (let n = 0; n < 30; n++) assert.equal((await api('POST', url, users.a.token, { type: 'rect', x: n, y: n })).status, 201);
        })(),
      ]);
      editing = false;
      await compactor;

      const expected = 1 + 2 * (120 - 12) + 30;
      await waitFor(() => a.objects.size === expected && b.objects.size === expected, 'both clients see every object');
      const live = await srv.manager.get(boardId);
      await waitFor(() => view(live.doc) === view(a.doc) && view(a.doc) === view(b.doc), 'clients and server agree');
      await live.flush();
      srv.manager.release(live);
      assert.ok(compactions > 0, 'the extra compactor ran');
      assert.ok((await count('board_snapshots', boardId)) > 3, 'several snapshots were written');
      assert.equal(view(await stored(boardId)), view(a.doc), 'storage holds exactly the live board');

      a.provider.destroy();
      b.provider.destroy();
      const before = view(a.doc);
      await srv.close();
      await start();
      assert.equal(await count('board_updates', boardId), 0, 'closing the board compacted what was left');
      const reloaded = await srv.manager.get(boardId);
      assert.equal(view(reloaded.doc), before);
      srv.manager.release(reloaded);
    } finally {
      historyConfig.compactEvery = every;
    }
  });

  test('a crash in the middle of compaction keeps every edit, and the next compaction works', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor' });
    const url = `/api/boards/${boardId}/objects`;
    for (let i = 0; i < 20; i++) await api('POST', url, users.editor.token, { type: 'rect', x: i, y: i });
    assert.ok(await compact(boardId));
    for (let i = 0; i < 10; i++) await api('POST', url, users.editor.token, { type: 'sticky', x: i, y: i, text: `n${i}` });
    const expected = view(await stored(boardId));
    const snaps = await count('board_snapshots', boardId);
    const ups = await count('board_updates', boardId);
    assert.equal(ups, 10);

    // the database connection dies after the snapshot is written and the old updates are deleted, before commit
    await assert.rejects(
      compact(boardId, {
        beforeCommit: async (client) => {
          const pid = (await client.query('select pg_backend_pid() as pid')).rows[0].pid;
          await pool.query('select pg_terminate_backend($1)', [pid]);
        },
      }),
    );
    // the process stops right before commit
    await assert.rejects(compact(boardId, { beforeCommit: async () => { throw new Error('crash'); } }), /crash/);

    assert.equal(await count('board_snapshots', boardId), snaps, 'no half-written snapshot');
    assert.equal(await count('board_updates', boardId), ups, 'no update was lost');
    assert.equal(view(await stored(boardId)), expected);

    assert.ok(await compact(boardId));
    assert.equal(await count('board_updates', boardId), 0);
    assert.equal(view(await stored(boardId)), expected);
    await srv.manager.drop(boardId);
    assert.equal((await api('GET', url, users.editor.token)).body.objects.length, 30);
  });
});

describe('versions', () => {
  test('a restore with two clients connected reaches both, keeps the history and can itself be undone', async () => {
    const { boardId, owner, users } = await newBoard({ ed: 'editor' });
    const base = `/api/boards/${boardId}/versions`;
    const [a, b] = await Promise.all([connect(boardId, owner.token), connect(boardId, users.ed.token)]);
    for (const id of ['o1', 'o2', 'o3']) addLocal(a, id, { text: `${id} first` });
    await waitFor(() => b.objects.size === 3, 'b sees the first objects');
    const v1 = await api('POST', base, owner.token);
    assert.equal(v1.status, 200);
    assert.ok(v1.body.version);
    const first = view(a.doc);

    b.objects.delete('o1');
    b.objects.get('o2')!.set('text', 'o2 changed');
    addLocal(b, 'o4');
    await waitFor(() => a.objects.size === 3 && a.objects.has('o4'), 'a sees the second state');
    const second = view(b.doc);

    const r = await api('POST', `${base}/${v1.body.version}/restore`, users.ed.token);
    assert.equal(r.status, 200);
    assert.equal(r.body.restoredFrom, v1.body.version);
    assert.ok(r.body.version && r.body.savedBefore);
    await waitFor(() => view(a.doc) === first && view(b.doc) === first, 'both clients show the restored board');
    assert.ok(a.provider.wsconnected && b.provider.wsconnected, 'nobody was disconnected');

    const list = (await api('GET', base, owner.token)).body.versions as { id: string; restoredFrom: string | null; authors: { name: string }[]; objectCount: number }[];
    assert.deepEqual(list.map((v) => v.id), [r.body.version, r.body.savedBefore, v1.body.version], 'newest first, nothing deleted');
    assert.equal(list[0].restoredFrom, v1.body.version);
    assert.deepEqual(list[0].authors.map((u) => u.name), ['ed'], 'the restore is credited to the person who did it');
    assert.deepEqual(list[1].authors.map((u) => u.name), ['ed']);
    assert.deepEqual(list[2].authors.map((u) => u.name), ['owner']);
    assert.deepEqual(list.map((v) => v.objectCount), [3, 3, 3]);

    const old = await api('GET', `${base}/${r.body.savedBefore}`, owner.token);
    assert.equal(old.status, 200);
    assert.equal(JSON.stringify(old.body.objects.sort((x: { id: string }, y: { id: string }) => x.id.localeCompare(y.id))), second);

    // the state before the restore is a version, so the restore can be reversed
    assert.equal((await api('POST', `${base}/${r.body.savedBefore}/restore`, owner.token)).status, 200);
    await waitFor(() => view(a.doc) === second && view(b.doc) === second, 'undoing the restore reaches both clients');

    // edits after a restore still work and are saved
    addLocal(a, 'o5');
    await waitFor(async () => (await api('GET', `/api/boards/${boardId}/objects`, owner.token)).body.objects.length === 4, 'new edit saved');
    await srv.manager.drop(boardId);
    assert.equal(view(await stored(boardId)), view(a.doc));
  });

  test('only owners and editors see or restore versions; bad ids are refused', async () => {
    const { boardId, owner, users } = await newBoard({ viewer: 'viewer', commenter: 'commenter', editor: 'editor' });
    const other = await newBoard();
    const stranger = await newUser('stranger');
    await api('POST', `/api/boards/${boardId}/objects`, owner.token, { type: 'rect', x: 1, y: 1 });
    await api('POST', `/api/boards/${other.boardId}/objects`, other.owner.token, { type: 'rect', x: 1, y: 1 });
    const v = (await api('POST', `/api/boards/${boardId}/versions`, owner.token)).body.version as string;
    const otherV = (await api('POST', `/api/boards/${other.boardId}/versions`, other.owner.token)).body.version as string;
    const base = `/api/boards/${boardId}/versions`;
    const calls: [string, string][] = [['GET', base], ['POST', base], ['GET', `${base}/${v}`], ['POST', `${base}/${v}/restore`]];

    for (const [m, u] of calls) {
      assert.equal((await api(m, u)).status, 401, `${m} ${u} without a token`);
      assert.equal((await api(m, u, stranger.token)).status, 404, `${m} ${u} stranger`);
      for (const who of ['viewer', 'commenter']) assert.equal((await api(m, u, users[who].token)).status, 403, `${m} ${u} ${who}`);
      assert.equal((await api(m, u, users.editor.token)).status, 200, `${m} ${u} editor`);
    }
    // nothing changed since the last version
    assert.equal((await api('POST', base, owner.token)).body.version, null);
    for (const bad of ['abc', '0', '-1', '1.5', '99999999999999999999']) {
      assert.equal((await api('GET', `${base}/${bad}`, owner.token)).status, 400, bad);
      assert.equal((await api('POST', `${base}/${bad}/restore`, owner.token)).status, 400, bad);
    }
    assert.equal((await api('GET', `${base}/${otherV}`, owner.token)).status, 404, 'a version of another board');
    assert.equal((await api('POST', `${base}/${otherV}/restore`, owner.token)).status, 404);
    assert.equal((await api('GET', `${base}/999999999`, owner.token)).status, 404);
    assert.equal((await api('GET', `${base}?limit=0`, owner.token)).status, 400);
    assert.equal((await api('GET', `${base}?before=x`, owner.token)).status, 400);
    const page = (await api('GET', `${base}?limit=1&before=${Number(v) + 1}`, owner.token)).body.versions;
    assert.deepEqual(page.map((x: { id: string }) => x.id), [v]);
  });
});

describe('performance', () => {
  test('loading a 2,000-object board from storage', async () => {
    const { boardId, users } = await newBoard({ editor: 'editor' });
    // build the board as 2,000 separate stored updates, the way it looks before any compaction
    const doc = new Y.Doc();
    const updates: Buffer[] = [];
    doc.on('update', (u: Uint8Array) => updates.push(Buffer.from(u)));
    const objects = doc.getMap<Y.Map<unknown>>('objects');
    for (let i = 0; i < 2000; i++) {
      objects.set(`o${i}`, new Y.Map(Object.entries({
        type: i % 6 === 5 ? 'connector' : 'sticky', x: (i % 50) * 120, y: Math.floor(i / 50) * 120, w: 100, h: 80,
        text: `Idea number ${i}: something worth discussing`, color: '#ffd966',
      })));
    }
    await pool.query('insert into board_updates (board_id, data) select $1, unnest($2::bytea[])', [boardId, updates]);
    const expected = view(doc);

    const timeLoad = async () => {
      await srv.manager.drop(boardId);
      const t = performance.now();
      const bd = await srv.manager.get(boardId);
      const ms = performance.now() - t;
      assert.equal(view(bd.doc), expected);
      srv.manager.release(bd);
      return ms;
    };
    const every = historyConfig.compactEvery;
    historyConfig.compactEvery = 1e9;
    let raw: number;
    try {
      raw = await timeLoad();
    } finally {
      historyConfig.compactEvery = every;
    }
    assert.ok(await compact(boardId));
    const compacted: number[] = [];
    for (let i = 0; i < 5; i++) compacted.push(await timeLoad());
    compacted.sort((x, y) => x - y);

    // a browser opening the board: connect and receive all 2,000 objects
    await srv.manager.drop(boardId);
    const t = performance.now();
    const c = await connect(boardId, users.editor.token);
    await waitFor(() => c.objects.size === 2000, 'browser has every object');
    const browser = performance.now() - t;
    c.provider.destroy();

    console.log(
      `2,000-object load: ${raw.toFixed(0)} ms from 2,000 updates, ${compacted[2].toFixed(0)} ms median from a snapshot ` +
        `(min ${compacted[0].toFixed(0)}, max ${compacted[4].toFixed(0)}), ${browser.toFixed(0)} ms until a connected browser has it all`,
    );
    assert.ok(compacted[4] < 2000 && browser < 2000, 'under the 2 second target');
  });
});
