// Release check: `npm run check:live -- <address> [--insecure]`.
// Tests a running copy of Mirro from the outside, using only its public address and the test hooks.
// Later tasks add their own checks to the `checks` list below.
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import { withTickets } from './test-tickets.js';

// counted from when the process starts, leaving room under 60 s for npm and the summary
export const TIME_LIMIT_MS = 50_000;
const LIVE_CLIENTS = 12;
const LIVE_OBJECTS_EACH = 10;
const API_PAIRS = 150; // each pair is one create and one update: 300 API calls
const DROPPED = 200;

type Session = { board_id: string; owner_token: string; editor_token: string; commenter_token: string; viewer_token: string };
type Role = 'owner' | 'editor' | 'commenter' | 'viewer';
const ROLES: Role[] = ['owner', 'editor', 'commenter', 'viewer'];
type Client = { provider: WebsocketProvider; objects: Y.Map<Y.Map<unknown>> };
type Reply = { status: number; body: any; type: string };

class Failed extends Error {}
function expect(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Failed(message);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// keeps a failure to one short line
const short = (problems: string[]) => problems.slice(0, 3).join('; ') + (problems.length > 3 ? `; and ${problems.length - 3} more` : '');
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// a short reason that never contains a token or the request body
function reason(e: unknown): string {
  if (e instanceof Failed) return e.message;
  const err = e as { message?: string; cause?: { code?: string; message?: string } };
  const cause = err?.cause?.code ?? err?.cause?.message;
  const text = cause ? `${err.message}: ${cause}` : String(err?.message ?? e);
  return /CERT|SELF_SIGNED|certificate/i.test(text) ? `${text} (use --insecure for a local certificate)` : text;
}

async function pool<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  }));
}

export class Site {
  readonly base: string;
  readonly wsBase: string;
  session: Session | null = null;
  private clients: Client[] = [];
  private sockets = new Set<WebSocket>();

  constructor(address: string) {
    const url = new URL(address);
    this.base = url.origin;
    this.wsBase = `${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}/sync`;
    // every live client adds an exit listener
    process.setMaxListeners(Math.max(process.getMaxListeners(), 100));
  }

  async call(method: string, path: string, token?: string, payload?: unknown): Promise<Reply> {
    const res = await fetch(this.base + path, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
    const type = res.headers.get('content-type') ?? '';
    const text = await res.text();
    let body: unknown = text;
    if (type.includes('json')) {
      try {
        body = JSON.parse(text);
      } catch {
        /* keep the text */
      }
    }
    return { status: res.status, body, type };
  }

  need(): Session {
    expect(this.session, 'no eval session (the eval check failed)');
    return this.session;
  }

  token(role: Role) {
    return this.need()[`${role}_token`];
  }

  objectsPath(id = '') {
    return `/api/boards/${this.need().board_id}/objects${id ? `/${id}` : ''}`;
  }

  async objects(token = this.token('owner')): Promise<Record<string, any>[]> {
    const r = await this.call('GET', this.objectsPath(), token);
    expect(r.status === 200 && Array.isArray(r.body?.objects), `objects list returned ${r.status}`);
    return r.body.objects;
  }

  async ticket(token: string) {
    const r = await this.call('POST', `/sync/${this.need().board_id}/ticket`, token);
    if (r.status !== 200 || typeof r.body?.ticket !== 'string') throw new Failed(`ticket returned ${r.status}`);
    return r.body.ticket as string;
  }

  // a live client that connects the way a browser does: a fresh ticket for every (re)connect
  async connect(role: Role): Promise<Client> {
    const doc = new Y.Doc();
    const provider = new WebsocketProvider(this.wsBase, this.need().board_id, doc, {
      connect: false,
      WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
      disableBc: true,
    });
    const token = this.token(role);
    let last = '';
    withTickets(provider, () => this.ticket(token).catch((e) => {
      last = ` (last ticket request: ${reason(e)})`;
      throw e;
    }));
    const client = { provider, objects: doc.getMap<Y.Map<unknown>>('objects') };
    this.clients.push(client);
    try {
      await waitFor(() => provider.synced, `${role} live client to connect`, 25_000);
    } catch (e) {
      throw new Failed(reason(e) + last);
    }
    return client;
  }

  // asks the server for its state on this client's own connection and waits for the answer;
  // the server handles a connection's messages in order, so everything sent before is handled
  async roundTrip(client: Client, what: string) {
    const { provider } = client;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 0);
    syncProtocol.writeSyncStep1(enc, provider.doc);
    provider.synced = false;
    expect(provider.ws?.readyState === WebSocket.OPEN, `${what} live client is not connected`);
    provider.ws.send(encoding.toUint8Array(enc));
    await waitFor(() => provider.synced, `the server to answer the ${what}`, 10_000);
  }

  // a raw connection, dropped on purpose at the given step
  async drop(step: 'request' | 'open' | 'first message' | 'half message') {
    const ticket = await this.ticket(this.token('editor'));
    const ws = new WebSocket(`${this.wsBase}/${this.need().board_id}?ticket=${ticket}`);
    this.sockets.add(ws);
    await new Promise<void>((resolve) => {
      const done = () => {
        ws.terminate();
        resolve();
      };
      ws.on('error', done);
      ws.on('close', done);
      ws.on('unexpected-response', (_req, res) => {
        res.resume();
        done();
      });
      // somewhere between sending the upgrade request and the server answering it
      if (step === 'request') return void setTimeout(done, Math.random() * 20);
      if (step === 'open') return void ws.on('open', done);
      ws.once('message', () => {
        // a sync message cut in the middle: claims 1000 bytes and sends 1
        if (step === 'half message') ws.send(Buffer.from([0, 2, 0xe8, 0x07, 1]));
        done();
      });
    });
    this.sockets.delete(ws);
  }

  close() {
    for (const c of this.clients) c.provider.destroy();
    for (const ws of this.sockets) ws.terminate();
    this.clients = [];
  }
}

async function waitFor(fn: () => boolean | Promise<boolean>, what: string, ms: number) {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > end) throw new Failed(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

const sticky = (text: string, i = 0) => ({ type: 'sticky', x: 40 * i, y: 40 * i, w: 120, h: 80, text });

function addLive(c: Client, id: string, text: string) {
  c.objects.set(id, new Y.Map<unknown>(Object.entries({ ...sticky(text), x: 1, y: 2 })));
}

export type Check = { name: string; run: (site: Site) => Promise<string | void> };

export const checks: Check[] = [
  {
    name: 'web page',
    async run(site) {
      const r = await site.call('GET', '/');
      expect(r.status === 200, `GET / returned ${r.status}`);
      expect(r.type.includes('text/html') && String(r.body).includes('id="root"'), 'GET / is not the Mirro app page');
    },
  },
  {
    name: 'api health',
    async run(site) {
      const r = await site.call('GET', '/api/health');
      expect(r.status === 200 && r.body?.status === 'ok' && r.body?.db === true, `/api/health returned ${r.status} ${JSON.stringify(r.body).slice(0, 80)}`);
    },
  },
  {
    name: 'sync health',
    async run(site) {
      const r = await site.call('GET', '/sync/health');
      expect(r.status === 200 && r.body?.status === 'ok', `/sync/health returned ${r.status} ${JSON.stringify(r.body).slice(0, 80)}`);
    },
  },
  {
    name: 'eval session',
    async run(site) {
      const r = await site.call('POST', '/api/eval/session');
      expect(r.status !== 404, 'POST /api/eval/session returned 404: the test hooks are off (set EVAL_MODE=1) or /api is not routed to the API');
      expect(r.status === 200, `POST /api/eval/session returned ${r.status}`);
      const b = r.body ?? {};
      expect(typeof b.board_id === 'string' && uuidRe.test(b.board_id), 'board_id is missing or not a UUID');
      for (const role of ROLES) expect(typeof b[`${role}_token`] === 'string' && b[`${role}_token`].length > 0, `${role}_token is missing`);
      site.session = b as Session;
      return `board ${b.board_id}`;
    },
  },
  {
    name: 'roles on object hooks',
    async run(site) {
      const path = site.objectsPath();
      const problems: string[] = [];
      const want = (what: string, got: number, expected: number) => {
        if (got !== expected) problems.push(`${what} ${got}, expected ${expected}`);
      };
      want('no token GET', (await site.call('GET', path)).status, 401);
      want('bad token GET', (await site.call('GET', path, 'not-a-token')).status, 401);
      want('no token POST', (await site.call('POST', path, undefined, sticky('anonymous'))).status, 401);

      const created: string[] = [];
      for (const role of ROLES) {
        const token = site.token(role);
        want(`${role} GET`, (await site.call('GET', path, token)).status, 200);
        const writer = role === 'owner' || role === 'editor';
        const post = await site.call('POST', path, token, sticky(`by ${role}`));
        want(`${role} POST`, post.status, writer ? 201 : 403);
        if (post.status === 201) {
          if (typeof post.body?.id === 'string') created.push(post.body.id);
          else problems.push(`${role} POST returned no id`);
        }
      }
      expect(created.length > 0, short(problems) || 'no object was created');
      const target = created[0];
      for (const role of ROLES) {
        const writer = role === 'owner' || role === 'editor';
        want(`${role} PATCH`, (await site.call('PATCH', site.objectsPath(target), site.token(role), { text: `patched by ${role}` })).status, writer ? 200 : 403);
      }
      want('editor PATCH missing object', (await site.call('PATCH', site.objectsPath('no-such-object'), site.token('editor'), { x: 1 })).status, 404);
      want('editor POST bad type', (await site.call('POST', path, site.token('editor'), { type: 'hexagon', x: 1, y: 1 })).status, 400);

      const list = await site.objects();
      const texts = list.map((o) => String(o.text));
      for (const role of ['commenter', 'viewer']) {
        if (texts.some((t) => t.includes(role))) problems.push(`a refused ${role} write changed the board`);
      }
      const t = list.find((o) => o.id === target);
      if (!t) problems.push('created object is missing from the list');
      else if (t.text !== 'patched by editor') problems.push(`allowed PATCH not saved (text is "${String(t.text).slice(0, 40)}")`);
      for (const f of ['type', 'x', 'y', 'w', 'h', 'text']) if (t && !(f in t)) problems.push(`object has no "${f}"`);
      expect(problems.length === 0, short(problems));
      return '4 roles, allowed and refused';
    },
  },
  {
    name: `${LIVE_CLIENTS} live clients + ${API_PAIRS * 2} API calls`,
    async run(site) {
      const run = randomBytes(3).toString('hex');
      const t0 = Date.now();
      const clients = await Promise.all(Array.from({ length: LIVE_CLIENTS }, (_, i) => site.connect(i % 2 ? 'editor' : 'owner')));
      const t1 = Date.now();
      const expected = new Map<string, string>();
      const errors: string[] = [];

      const live = Promise.all(clients.map(async (c, ci) => {
        for (let j = 0; j < LIVE_OBJECTS_EACH; j++) {
          const id = `live-${run}-${ci}-${j}`;
          addLive(c, id, id);
          expected.set(id, id);
          await sleep(15);
        }
      }));
      const api = pool(Array.from({ length: API_PAIRS }, (_, i) => i), 20, async (i) => {
        const token = site.token(i % 2 ? 'editor' : 'owner');
        const r = await site.call('POST', site.objectsPath(), token, sticky(`api-${run}-${i}`, i));
        if (r.status !== 201 || typeof r.body?.id !== 'string') return void errors.push(`POST ${r.status}`);
        const text = `api-${run}-${i}-patched`;
        const p = await site.call('PATCH', site.objectsPath(r.body.id), token, { text });
        if (p.status !== 200) return void errors.push(`PATCH ${p.status}`);
        expected.set(r.body.id, text);
      });
      await Promise.all([live, api]);
      const t2 = Date.now();
      expect(errors.length === 0, `${errors.length} API calls failed (${[...new Set(errors)].slice(0, 3).join(', ')})`);

      const missingIn = (texts: (id: string) => unknown) => [...expected].filter(([id, text]) => texts(id) !== text).length;
      let restMissing = 0;
      let clientMissing = 0;
      try {
        await waitFor(async () => {
          const list = await site.objects();
          const byId = new Map(list.map((o) => [o.id, o.text]));
          restMissing = missingIn((id) => byId.get(id));
          clientMissing = clients.reduce((n, c) => n + missingIn((id) => c.objects.get(id)?.get('text')), 0);
          return restMissing === 0 && clientMissing === 0;
        }, 'every edit to arrive', 20_000);
      } catch {
        throw new Failed(`edits lost: ${restMissing} missing in the API, ${clientMissing} missing across live clients`);
      }
      const secs = (a: number, b: number) => `${((b - a) / 1000).toFixed(1)} s`;
      return `${expected.size} objects, the same in all ${LIVE_CLIENTS} clients and the API (connect ${secs(t0, t1)}, edits ${secs(t1, t2)}, arrive ${secs(t2, Date.now())})`;
    },
  },
  {
    name: 'viewer live edit refused',
    async run(site) {
      const run = randomBytes(3).toString('hex');
      const editor = await site.connect('editor');
      const viewer = await site.connect('viewer');
      const commenter = await site.connect('commenter');
      const r = await site.call('POST', site.objectsPath(), site.token('editor'), sticky(`target-${run}`));
      expect(r.status === 201, `editor POST returned ${r.status}`);
      const target = r.body.id as string;
      await waitFor(() => !!viewer.objects.get(target) && !!commenter.objects.get(target), 'the viewer to see a new object', 10_000);

      addLive(viewer, `viewer-${run}`, 'viewer was here');
      viewer.objects.get(target)!.set('text', 'changed by viewer');
      addLive(commenter, `commenter-${run}`, 'commenter was here');
      // once the server has answered on their own connections, their edits were handled (refused or not)
      await Promise.all([site.roundTrip(viewer, 'viewer'), site.roundTrip(commenter, 'commenter')]);
      // an edit sent after that; once it is saved, anything wrongly accepted before it is saved too
      addLive(editor, `after-${run}`, 'after');
      await waitFor(async () => (await site.objects()).some((o) => o.id === `after-${run}`), 'a later editor edit', 10_000);
      await waitFor(() => !!editor.objects.get(`after-${run}`), 'the editor to see its own edit', 5_000);
      const list = await site.objects();
      expect(!list.some((o) => o.id === `viewer-${run}`), 'a viewer created an object over the live connection');
      expect(!list.some((o) => o.id === `commenter-${run}`), 'a commenter created an object over the live connection');
      expect(list.find((o) => o.id === target)?.text === `target-${run}`, 'a viewer changed an object over the live connection');
      expect(!editor.objects.get(`viewer-${run}`) && !editor.objects.get(`commenter-${run}`), 'a viewer or commenter edit reached another client');
      expect(editor.objects.get(target)?.get('text') === `target-${run}`, 'a viewer change reached another client');
      await waitFor(() => !!viewer.objects.get(`after-${run}`), 'the viewer to keep receiving edits', 5_000);
      return 'viewer and commenter edits ignored';
    },
  },
  {
    name: `${DROPPED} dropped connections`,
    async run(site) {
      // a client that stays connected the whole time: if the server crashed and restarted, it was cut off
      const watcher = await site.connect('viewer');
      let cutOff = 0;
      watcher.provider.on('status', ({ status }: { status: string }) => {
        if (status === 'disconnected') cutOff++;
      });
      const steps = ['request', 'open', 'first message', 'half message'] as const;
      await pool(Array.from({ length: DROPPED }, (_, i) => steps[i % steps.length]), 25, (step) => site.drop(step));
      const health = await site.call('GET', '/sync/health');
      expect(health.status === 200, `sync server is down after the drops (${health.status})`);
      expect(cutOff === 0 && watcher.provider.wsconnected, 'a client that stayed connected was cut off during the drops (did the sync server restart?)');
      const run = randomBytes(3).toString('hex');
      const fresh = await site.connect('editor');
      addLive(fresh, `drop-${run}`, 'after drops');
      await waitFor(async () => (await site.objects()).some((o) => o.id === `drop-${run}`), 'a new live edit to save after the drops', 10_000);
      return 'server still accepts and saves live edits';
    },
  },
];

export type Result = { name: string; ok: boolean; detail: string; ms: number };

export async function runChecks(
  address: string,
  opts: { log?: (line: string) => void; timeLimitMs?: number; only?: Check[]; startedAt?: number } = {},
) {
  const log = opts.log ?? ((line: string) => console.log(line));
  const site = new Site(address);
  const started = opts.startedAt ?? Date.now();
  const deadline = started + (opts.timeLimitMs ?? TIME_LIMIT_MS);
  const results: Result[] = [];
  try {
    for (const check of opts.only ?? checks) {
      const t0 = Date.now();
      let ok = false;
      let detail = '';
      const left = deadline - t0;
      if (left <= 0) {
        detail = 'skipped: out of time';
      } else {
        let timer: NodeJS.Timeout | undefined;
        try {
          const out = await Promise.race([
            check.run(site),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Failed('out of time')), left);
            }),
          ]);
          ok = true;
          detail = out ?? '';
        } catch (e) {
          detail = reason(e);
        } finally {
          clearTimeout(timer);
        }
      }
      const ms = Date.now() - t0;
      results.push({ name: check.name, ok, detail, ms });
      log(`${ok ? 'ok  ' : 'FAIL'} ${check.name}${detail ? `: ${detail}` : ''} (${ms} ms)`);
    }
  } finally {
    site.close();
  }
  const failed = results.filter((r) => !r.ok).length;
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const pass = failed === 0;
  log(pass ? `PASS ${results.length} checks in ${secs} s` : `FAIL ${failed} of ${results.length} checks failed, ${secs} s`);
  return { pass, results };
}

export function parseArgs(argv: string[]): { address: string; insecure: boolean } | null {
  const positional = argv.filter((a) => !a.startsWith('--'));
  const address = positional[0];
  if (positional.length !== 1 || argv.some((a) => a.startsWith('--') && a !== '--insecure')) return null;
  try {
    if (!['http:', 'https:'].includes(new URL(address).protocol)) return null;
  } catch {
    return null;
  }
  return { address, insecure: argv.includes('--insecure') };
}

async function main(argv: string[]) {
  const args = parseArgs(argv);
  if (!args) {
    console.error('usage: npm run check:live -- <address> [--insecure]\n  example: npm run check:live -- https://localhost --insecure\n  --insecure accepts a local (self-signed) certificate; off by default');
    process.exit(2);
  }
  // only for the laptop's local certificate; never the default
  if (args.insecure) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    // the user asked for it; keep Node's warning about it out of the check lines
    const emit = process.emitWarning.bind(process) as (...a: unknown[]) => void;
    process.emitWarning = ((w: unknown, ...rest: unknown[]) => {
      if (!String(w).includes('NODE_TLS_REJECT_UNAUTHORIZED')) emit(w, ...rest);
    }) as typeof process.emitWarning;
  }
  const { pass } = await runChecks(args.address, { startedAt: performance.timeOrigin });
  process.exit(pass ? 0 : 1);
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('src/check-live.ts')) {
  await main(process.argv.slice(2));
}
