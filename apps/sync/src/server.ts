import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { config, getBoardRole, pool, rank, type Role } from './config.js';
import { BoardDoc, DocManager, MSG_AWARENESS, MSG_SYNC, type Peer } from './docs.js';
import { createBody, createObject, listObjects, patchBody, patchObject } from './objects.js';
import { CommentRelay } from './comments.js';
import { applyBody, applyRun, listRuns, undoRun } from './ai.js';
import { registerHistoryRoutes, withClient } from './history.js';
import { RedisLink } from './link.js';

const uuid = z.uuid();

const hashTicket = (ticket: string) => createHash('sha256').update(ticket).digest();

// A ticket opens one live connection to one board. It is stored in the database (as a hash),
// so any sync server can accept it, and the delete makes sure it is used only once.
async function issueTicket(userId: string, boardId: string) {
  const ticket = randomBytes(32).toString('base64url');
  await pool.query('delete from sync_tickets where expires_at < now()');
  await pool.query(
    `insert into sync_tickets (hash, user_id, board_id, expires_at)
     values ($1, $2, $3, now() + $4 * interval '1 millisecond')`,
    [hashTicket(ticket), userId, boardId, config.ticketTtlMs],
  );
  return ticket;
}

// the user the ticket was issued to, or null if it is unknown, used, expired or for another board
async function useTicket(ticket: string | null, boardId: string): Promise<string | null> {
  if (!ticket || ticket.length > 100) return null;
  const { rows } = await pool.query(
    'delete from sync_tickets where hash = $1 returning user_id, board_id, expires_at > now() as fresh',
    [hashTicket(ticket)],
  );
  const t = rows[0];
  return t && t.fresh && t.board_id === boardId ? (t.user_id as string) : null;
}

function userFromToken(token: string | undefined): string | null {
  if (!token) return null;
  try {
    const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    return typeof p === 'string' || !p.sub ? null : p.sub;
  } catch {
    return null;
  }
}

class Conn implements Peer {
  controlled = new Set<number>();
  private timer: NodeJS.Timeout;
  private onAwareness: (c: { added: number[]; removed: number[] }, origin: unknown) => void;

  constructor(
    private ws: WebSocket,
    private bd: BoardDoc,
    private manager: DocManager,
    private relay: CommentRelay,
    readonly userId: string,
    private canWrite: boolean,
  ) {
    this.onAwareness = ({ added, removed }, origin) => {
      if (origin !== this) return;
      added.forEach((id) => this.controlled.add(id));
      removed.forEach((id) => this.controlled.delete(id));
    };
    bd.awareness.on('update', this.onAwareness);
    bd.peers.add(this);
    relay.add(bd.id, this);

    // a role change or removal reaches boards that are already open
    this.timer = setInterval(() => void this.revalidate(), config.revalidateMs);
    this.timer.unref();

    ws.on('message', (data: Buffer) => this.handle(new Uint8Array(data)));
    ws.on('close', () => this.cleanup());
    ws.on('error', () => ws.terminate());

    // ask for the client's missing changes (offline edits) and send ours
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeSyncStep1(enc, bd.doc);
    this.send(encoding.toUint8Array(enc));
    const states = bd.awareness.getStates();
    if (states.size > 0) {
      const a = encoding.createEncoder();
      encoding.writeVarUint(a, MSG_AWARENESS);
      encoding.writeVarUint8Array(a, awarenessProtocol.encodeAwarenessUpdate(bd.awareness, [...states.keys()]));
      this.send(encoding.toUint8Array(a));
    }
  }

  send(data: Uint8Array) {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(data);
  }

  close() {
    this.ws.close(4000, 'reconnect');
  }

  private async revalidate() {
    try {
      const role = await getBoardRole(this.userId, this.bd.id);
      if (!role) return this.ws.close(4403, 'access removed');
      this.canWrite = rank[role] >= rank.editor;
    } catch {
      /* keep the last known role until the database answers */
    }
  }

  private handle(msg: Uint8Array) {
    try {
      const dec = decoding.createDecoder(msg);
      const type = decoding.readVarUint(dec);
      if (type === MSG_SYNC) {
        const syncType = decoding.readVarUint(dec);
        if (syncType === 0) {
          const enc = encoding.createEncoder();
          encoding.writeVarUint(enc, MSG_SYNC);
          syncProtocol.readSyncStep1(dec, enc, this.bd.doc);
          this.send(encoding.toUint8Array(enc));
        } else if (this.canWrite) {
          Y.applyUpdate(this.bd.doc, decoding.readVarUint8Array(dec), this);
        }
      } else if (type === MSG_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(this.bd.awareness, decoding.readVarUint8Array(dec), this);
      }
    } catch {
      /* ignore malformed messages */
    }
  }

  private cleanup() {
    clearInterval(this.timer);
    this.bd.awareness.off('update', this.onAwareness);
    this.bd.peers.delete(this);
    this.relay.remove(this.bd.id, this);
    awarenessProtocol.removeAwarenessStates(this.bd.awareness, [...this.controlled], null);
    this.manager.release(this.bd);
  }
}

export interface ServerOptions {
  // defaults come from config (REDIS_URL, SYNC_SERVER_NAME, SYNC_CATCHUP_MS); tests run two servers in one process
  redisUrl?: string;
  name?: string;
  catchUpMs?: number;
}

export function buildServer(opts: ServerOptions = {}) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  const name = opts.name ?? config.serverName;
  const redisUrl = opts.redisUrl ?? config.redisUrl;
  const link = redisUrl ? new RedisLink(redisUrl) : null;
  const manager = new DocManager(link, opts.catchUpMs ?? config.catchUpMs);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  const relay = new CommentRelay();
  app.addHook('onReady', async () => {
    await link?.start();
    await relay.start();
  });
  // which server answered, for demos and for debugging behind the proxy
  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-sync-server', name);
  });

  app.get('/sync/health', async () => ({ status: 'ok', server: name, redis: link ? link.status : 'off' }));

  // With several servers, two copies could apply or undo the same AI run at the same moment.
  // A Postgres lock per run makes the second wait; its catch-up then sees the first and calls it a duplicate.
  // The lock lives on its own small pool: the work inside it needs the main pool (catch-up, saving), so
  // holding a main-pool client here could use up the pool and wait forever.
  const lockPool = link ? new pg.Pool({ connectionString: config.databaseUrl, max: 4 }) : null;
  lockPool?.on('error', (err) => console.error('idle lock connection lost:', err.message));
  async function oneAtATime<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (!lockPool) return fn();
    return withClient(async (client) => {
      await client.query('begin');
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 22))', [key]);
      const r = await fn();
      await client.query('commit');
      return r;
    }, lockPool);
  }

  // 401 no/bad token, 404 not a member (hides the board), 403 role too low, 400 bad id
  async function access(request: FastifyRequest, reply: FastifyReply, min: Role) {
    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    const userId = scheme === 'Bearer' ? userFromToken(token) : null;
    if (!userId) return void reply.code(401).send({ error: 'Unauthorized' });
    const id = uuid.safeParse((request.params as { id: string }).id);
    if (!id.success) return void reply.code(400).send({ error: 'invalid board id' });
    const role = await getBoardRole(userId, id.data);
    if (!role) return void reply.code(404).send({ error: 'Board not found' });
    if (rank[role] < rank[min]) return void reply.code(403).send({ error: 'Forbidden' });
    return { boardId: id.data, userId };
  }

  // Internal calls from the ai-worker. Not routed by the public proxy, and refused without the shared secret.
  // A wrong or missing secret gets the same 404 as an unknown address.
  const secretHash = (s: string) => createHash('sha256').update(s).digest();
  function internal(request: FastifyRequest, reply: FastifyReply) {
    const given = request.headers['x-internal-secret'];
    const ok =
      config.internalSecret !== '' &&
      typeof given === 'string' &&
      timingSafeEqual(secretHash(given), secretHash(config.internalSecret));
    if (!ok) reply.code(404).send({ error: 'Not found' });
    return ok;
  }

  // the browser asks for a fresh ticket before every (re)connect; the login token never goes in the address
  app.post('/sync/:id/ticket', async (request, reply) => {
    const a = await access(request, reply, 'viewer');
    if (!a) return;
    reply.header('cache-control', 'no-store');
    return { ticket: await issueTicket(a.userId, a.boardId) };
  });

  app.get('/api/boards/:id/objects', async (request, reply) => {
    const a = await access(request, reply, 'viewer');
    if (!a) return;
    const bd = await manager.get(a.boardId);
    const objects = listObjects(bd.doc);
    manager.release(bd);
    return { objects };
  });

  app.post('/api/boards/:id/objects', async (request, reply) => {
    const a = await access(request, reply, 'editor');
    if (!a) return;
    const body = createBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid input' });
    const bd = await manager.get(a.boardId);
    try {
      const id = createObject(bd.doc, body.data);
      if (!id) return reply.code(409).send({ error: 'board is full' });
      await bd.flush();
      return reply.code(201).send({ id });
    } catch {
      return reply.code(500).send({ error: 'could not save' });
    } finally {
      manager.release(bd);
    }
  });

  app.patch('/api/boards/:id/objects/:oid', async (request, reply) => {
    const a = await access(request, reply, 'editor');
    if (!a) return;
    const oid = z.string().min(1).max(64).safeParse((request.params as { oid: string }).oid);
    const body = patchBody.safeParse(request.body);
    if (!oid.success || !body.success) return reply.code(400).send({ error: 'invalid input' });
    const bd = await manager.get(a.boardId);
    try {
      const result = patchObject(bd.doc, oid.data, body.data);
      if (result === 'missing') return reply.code(404).send({ error: 'Object not found' });
      if (result === 'invalid') return reply.code(400).send({ error: 'invalid input' });
      await bd.flush();
      return { id: oid.data };
    } catch {
      return reply.code(500).send({ error: 'could not save' });
    } finally {
      manager.release(bd);
    }
  });

  // AI runs recorded in the board data (decision 6). Any member can see them; editors can undo one.
  app.get('/api/boards/:id/ai-runs', async (request, reply) => {
    const a = await access(request, reply, 'viewer');
    if (!a) return;
    const bd = await manager.get(a.boardId);
    try {
      return { runs: listRuns(bd.doc) };
    } finally {
      manager.release(bd);
    }
  });

  app.post('/api/boards/:id/ai-runs/:runId/undo', async (request, reply) => {
    const a = await access(request, reply, 'editor');
    if (!a) return;
    const runId = uuid.safeParse((request.params as { runId: string }).runId);
    if (!runId.success) return reply.code(404).send({ error: 'AI result not found' });
    const bd = await manager.get(a.boardId);
    try {
      const r = await oneAtATime(`ai:${runId.data}`, async () => {
        if (link) await bd.catchUp();
        const r = undoRun(bd.doc, runId.data, a.userId);
        if (r.status === 'undone') await bd.flush();
        return r;
      });
      if (r.status === 'missing') return reply.code(404).send({ error: 'AI result not found' });
      if (r.status === 'already') return reply.code(409).send({ error: 'This AI result was already undone' });
      return { removed: r.removed, restored: r.restored, kept: r.kept };
    } catch {
      return reply.code(500).send({ error: 'could not save' });
    } finally {
      manager.release(bd);
    }
  });

  app.get('/internal/boards/:id/objects', async (request, reply) => {
    if (!internal(request, reply)) return;
    const id = uuid.safeParse((request.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: 'invalid board id' });
    const bd = await manager.get(id.data);
    try {
      return { objects: listObjects(bd.doc) };
    } finally {
      manager.release(bd);
    }
  });

  // Decision 5: the worker hands the finished result to the sync server, which applies it as one edit.
  // The person who asked may have left; the result is still applied, but only while they can still edit.
  app.post('/internal/ai/apply', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    if (!internal(request, reply)) return;
    const body = applyBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid result' });
    const role = await getBoardRole(body.data.userId, body.data.boardId);
    if (!role || rank[role] < rank.editor) return reply.code(403).send({ error: 'the person who asked can no longer edit this board' });
    const bd = await manager.get(body.data.boardId);
    try {
      const r = await oneAtATime(`ai:${body.data.runId}`, async () => {
        if (link) await bd.catchUp();
        const r = applyRun(bd.doc, body.data);
        // Also for 'duplicate': the first apply may still be on its way to the database. Its write is queued
        // on this document before this call, so flush waits for it, and fails if it failed. Only after that
        // may the worker mark the job done. (On another server, the lock above waited for it instead.)
        if (r.status === 'applied' || r.status === 'duplicate') await bd.flush();
        return r;
      });
      if (r.status === 'invalid') return reply.code(409).send({ error: r.error });
      if (r.status === 'full') return reply.code(409).send({ error: 'board is full' });
      return r;
    } catch {
      return reply.code(500).send({ error: 'could not save' });
    } finally {
      manager.release(bd);
    }
  });
  registerHistoryRoutes(app, manager, access);

  app.server.on('upgrade', async (req, socket, head) => {
    // a client that disconnects while we load its role must not crash the process
    socket.on('error', () => socket.destroy());
    const refuse = (code: number, text: string) => {
      if (socket.destroyed) return;
      socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    };
    let held: BoardDoc | null = null;
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      const m = /^\/sync\/([^/]+)$/.exec(url.pathname);
      if (!m) return refuse(404, 'Not Found');
      const boardId = uuid.safeParse(m[1]);
      if (!boardId.success) return refuse(400, 'Bad Request');
      const userId = await useTicket(url.searchParams.get('ticket'), boardId.data);
      if (!userId) return refuse(401, 'Unauthorized');
      const role = await getBoardRole(userId, boardId.data);
      if (!role) return refuse(404, 'Not Found');
      if (socket.destroyed) return;
      held = await manager.get(boardId.data);
      if (socket.destroyed) return manager.release(held);
      const bd = held;
      held = null;
      // if the handshake itself is refused (for example a bad Sec-WebSocket-Key) the callback never runs
      let accepted = false;
      socket.once('close', () => {
        if (!accepted) manager.release(bd);
      });
      wss.handleUpgrade(req, socket, head, (ws) => {
        accepted = true;
        new Conn(ws, bd, manager, relay, userId, rank[role] >= rank.editor);
      });
    } catch {
      if (held) manager.release(held);
      refuse(500, 'Server Error');
    }
  });
  return {
    app,
    manager,
    relay,
    link,
    name,
    async close() {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      await app.close();
      await relay.stop();
      await manager.closeAll();
      link?.close();
      await lockPool?.end();
    },
  };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('src/server.ts')) {
  await buildServer().app.listen({ port: config.port, host: '0.0.0.0' });
}

export { pool };
