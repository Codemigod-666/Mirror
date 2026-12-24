import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { config, pool } from './config.js';
import { buildServer } from './server.js';
import { checks, parseArgs, runChecks } from './check-live.js';

// Runs after the other test files, not beside them (see the sync "test" script): it loads the
// server like a real release check, which would slow down their own timing-sensitive tests.

process.env.NODE_ENV = 'test';

// A whole site in one process: the real sync server plus stand-ins for the web page, the API health
// address and the eval hook. `broken` breaks one thing on purpose.
let broken: '' | 'sync health' | 'viewer can write' | 'sync restarts' = '';
const srv = buildServer();
let base = '';
let tickets = 0;

srv.app.addHook('onRequest', async (request, reply) => {
  if (broken === 'sync health' && request.url === '/sync/health') return reply.code(503).send({ status: 'down' });
  // like a crash that Docker restarts at once: every live connection is closed, health stays ok
  const board = /^\/sync\/([^/]+)\/ticket$/.exec(request.url)?.[1];
  if (broken === 'sync restarts' && board && ++tickets === 40) void srv.manager.drop(board);
});
srv.app.get('/', async (_q, reply) => reply.type('text/html').send('<!doctype html><div id="root"></div>'));
srv.app.get('/api/health', async () => ({ status: 'ok', db: (await pool.query('select 1 as ok')).rows[0].ok === 1 }));
srv.app.post('/api/eval/session', async () => {
  const run = randomBytes(5).toString('hex');
  const ids: Record<string, string> = {};
  for (const role of ['owner', 'editor', 'commenter', 'viewer']) {
    const { rows } = await pool.query(
      `insert into users (email, name, password_hash) values ($1, $2, 'x') returning id`,
      [`check-${run}-${role}@test.invalid`, role],
    );
    ids[role] = rows[0].id;
  }
  const ws = await pool.query(`insert into workspaces (name, owner_id) values ('check', $1) returning id`, [ids.owner]);
  const b = await pool.query(`insert into boards (workspace_id, title, created_by) values ($1, 'check', $2) returning id`, [ws.rows[0].id, ids.owner]);
  for (const [role, id] of Object.entries(ids)) {
    const stored = broken === 'viewer can write' && role === 'viewer' ? 'editor' : role;
    await pool.query(`insert into board_members values ($1, $2, $3)`, [b.rows[0].id, id, stored]);
  }
  const token = (id: string) => jwt.sign({ sub: id }, config.jwtSecret, { expiresIn: '1h' });
  return {
    board_id: b.rows[0].id,
    owner_token: token(ids.owner),
    editor_token: token(ids.editor),
    commenter_token: token(ids.commenter),
    viewer_token: token(ids.viewer),
  };
});

// runs the real command in its own process, exactly as `npm run check:live -- <address>` does
function checkLive(...args: string[]) {
  const file = fileURLToPath(new URL('./check-live.ts', import.meta.url));
  return new Promise<{ code: number | null; out: string }>((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', file, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, out }));
  });
}
const lines = (out: string) => out.trim().split(/\r?\n/).filter((l) => /^(ok|FAIL|PASS) /.test(l));

before(async () => {
  // opening a database connection can take seconds on a busy laptop; keep a warm pool so the
  // time limit measures the check, not connection setup (a deployed server keeps its pool warm)
  (pool.options as { idleTimeoutMillis?: number }).idleTimeoutMillis = 120_000;
  await Promise.all(Array.from({ length: 10 }, () => pool.query('select pg_sleep(0.2)')));
  await srv.app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(srv.app.server.address() as { port: number }).port}`;
});
after(async () => {
  await srv.close();
  await pool.end();
});

describe('check:live', () => {
  test('passes on a correct site, in under 60 seconds', async () => {
    broken = '';
    const t0 = Date.now();
    const { code, out } = await checkLive(base);
    assert.equal(code, 0, out);
    const l = lines(out);
    assert.equal(l.length, 9, out);
    assert.ok(l.slice(0, 8).every((x) => x.startsWith('ok ')), out);
    assert.match(l[8], /^PASS /);
    assert.ok(Date.now() - t0 < 60_000);
  });

  // the broken-on-purpose runs use only the checks they need, in this process, to keep the test suite light
  async function runSome(names: string[]) {
    const out: string[] = [];
    const only = checks.filter((c) => names.includes(c.name));
    assert.equal(only.length, names.length);
    const r = await runChecks(base, { only, log: (l) => out.push(l) });
    return { pass: r.pass, out: out.join('\n') };
  }

  test('fails when the sync health address is broken', async () => {
    broken = 'sync health';
    const { pass, out } = await runSome(['web page', 'api health', 'sync health', 'eval session']);
    assert.equal(pass, false, out);
    assert.match(out, /^FAIL sync health: \/sync\/health returned 503/m);
    assert.match(out, /^ok   api health/m);
    assert.match(lines(out).at(-1)!, /^FAIL 1 of 4 checks failed/);
  });

  test('fails when a viewer can edit', async () => {
    broken = 'viewer can write';
    const { pass, out } = await runSome(['eval session', 'roles on object hooks', 'viewer live edit refused']);
    assert.equal(pass, false, out);
    assert.match(out, /^FAIL roles on object hooks: .*viewer POST 201, expected 403/m);
    assert.match(out, /^FAIL viewer live edit refused: a viewer created an object/m);
    assert.match(lines(out).at(-1)!, /^FAIL 2 of 3 checks failed/);
  });

  test('fails when the sync server restarts during the dropped connections', async () => {
    broken = 'sync restarts';
    tickets = 0;
    const { pass, out } = await runSome(['eval session', '200 dropped connections']);
    assert.equal(pass, false, out);
    assert.match(out, /^FAIL 200 dropped connections: a client that stayed connected was cut off/m);
  });

  test('refuses a missing or wrong address and unknown options', () => {
    for (const args of [[], ['not-an-address'], ['ftp://x'], [base, '--unknown'], [base, base]]) {
      assert.equal(parseArgs(args), null, args.join(' '));
    }
    assert.deepEqual(parseArgs([base]), { address: base, insecure: false });
    assert.deepEqual(parseArgs(['--insecure', 'https://localhost']), { address: 'https://localhost', insecure: true });
  });
  test('a site that is not running fails every check quickly, with a reason', async () => {
    const { code, out } = await checkLive('http://127.0.0.1:9');
    assert.equal(code, 1);
    assert.match(out, /^FAIL web page: fetch failed/m);
    assert.match(lines(out).at(-1)!, /^FAIL 8 of 8 checks failed/);
  });
});
