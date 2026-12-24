import * as Y from 'yjs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { pool, type Role } from './config.js';
import type { BoardDoc, DocManager } from './docs.js';
import { listObjects } from './objects.js';

export const historyConfig = {
  // compact after this many stored updates, or after this long since the last snapshot (whichever comes first)
  compactEvery: Number(process.env.SYNC_COMPACT_EVERY ?? 500),
  compactIntervalMs: Number(process.env.SYNC_COMPACT_INTERVAL_MS ?? 10 * 60_000),
};

export interface CompactOptions {
  restoredFrom?: string;
  // test hook: runs inside the transaction after the snapshot is written and the updates are deleted
  beforeCommit?: (client: pg.PoolClient) => Promise<void>;
}

// A checked-out client whose connection dies emits 'error'; without a listener that would stop the process.
// A broken client is destroyed instead of going back to the pool.
export async function withClient<T>(fn: (client: pg.PoolClient) => Promise<T>, from: pg.Pool = pool): Promise<T> {
  const client = await from.connect();
  const onError = () => {};
  client.on('error', onError);
  let broken = false;
  try {
    return await fn(client);
  } catch (err) {
    broken = true;
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.off('error', onError);
    client.release(broken);
  }
}

// The stored state of a board: the newest snapshot and every update that is not in it yet.
// One repeatable-read transaction, so a compaction that commits between the two reads cannot hide updates.
// The ids say which rows this copy already has, so a server linked to others can later read only what is new.
export async function loadState(boardId: string): Promise<{
  snapshot: Uint8Array | null;
  snapshotId: string | null;
  updates: Uint8Array[];
  updateIds: string[];
}> {
  return withClient(async (client) => {
    await client.query('begin isolation level repeatable read read only');
    // order by the table's column: a plain "id" would mean the text output, where '9' is newer than '10'
    const s = await client.query('select id::text, data from board_snapshots where board_id = $1 order by board_snapshots.id desc limit 1', [boardId]);
    const u = await client.query('select id::text, data from board_updates where board_id = $1 order by board_updates.id', [boardId]);
    await client.query('commit');
    return {
      snapshot: s.rows[0]?.data ?? null,
      snapshotId: s.rows[0]?.id ?? null,
      updates: u.rows.map((r) => r.data),
      updateIds: u.rows.map((r) => r.id),
    };
  });
}

// Merge the newest snapshot and the stored updates into a new snapshot, then delete exactly the updates
// that were merged. Updates written meanwhile are not seen, so they stay and are loaded on top of it.
// It is one transaction: a crash leaves either the old rows or the new snapshot, never a mix.
// Returns null when there is nothing new to compact.
export async function compact(boardId: string, opts: CompactOptions = {}): Promise<{ id: string } | null> {
  return withClient(async (client) => {
    await client.query('begin');
    // one compaction per board at a time, also across several sync servers
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 19))', [boardId]);
    const s = await client.query('select data from board_snapshots where board_id = $1 order by id desc limit 1', [boardId]);
    const u = await client.query(
      'select id, data, user_id, created_at from board_updates where board_id = $1 order by id',
      [boardId],
    );
    if (u.rows.length === 0) {
      await client.query('rollback');
      return null;
    }
    const doc = new Y.Doc();
    doc.transact(() => {
      if (s.rows[0]) Y.applyUpdate(doc, s.rows[0].data);
      for (const r of u.rows) Y.applyUpdate(doc, r.data);
    });
    const authors = [...new Set(u.rows.map((r) => r.user_id).filter(Boolean))];
    const editedAt = u.rows.reduce((m, r) => (r.created_at > m ? r.created_at : m), u.rows[0].created_at);
    const ins = await client.query(
      `insert into board_snapshots (board_id, data, object_count, authors, restored_from, edited_at)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [boardId, Buffer.from(Y.encodeStateAsUpdate(doc)), doc.getMap('objects').size, authors, opts.restoredFrom ?? null, editedAt],
    );
    doc.destroy();
    await client.query('delete from board_updates where id = any($1::bigint[])', [u.rows.map((r) => r.id)]);
    await opts.beforeCommit?.(client);
    await client.query('commit');
    return { id: String(ins.rows[0].id) };
  });
}

function sameValue(a: unknown, b: unknown) {
  if (a instanceof Y.AbstractType || b instanceof Y.AbstractType) {
    if (!(a instanceof Y.AbstractType) || !(b instanceof Y.AbstractType) || a.constructor !== b.constructor) return false;
    return JSON.stringify(a.toJSON()) === JSON.stringify(b.toJSON());
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

// Change `live` until it equals `target`, touching only what differs, so it is a normal edit for everyone.
function syncMap(live: Y.Map<unknown>, target: Y.Map<unknown>) {
  for (const key of [...live.keys()]) if (!target.has(key)) live.delete(key);
  target.forEach((value, key) => {
    const cur = live.get(key);
    if (value instanceof Y.Map && cur instanceof Y.Map) return syncMap(cur, value);
    if (live.has(key) && sameValue(cur, value)) return;
    live.set(key, value instanceof Y.AbstractType ? value.clone() : value);
  });
}

// Decision 8: a restore is a new edit that changes the board back. History is never deleted:
// the state just before the restore is saved as a version first, so the restore itself can be undone.
// Only the board objects are restored; other board data (such as the AI run log) keeps its history.
export async function restoreVersion(bd: BoardDoc, versionId: string, userId: string) {
  const { rows } = await pool.query('select data from board_snapshots where id = $1 and board_id = $2', [versionId, bd.id]);
  if (!rows[0]) return null;
  bd.restoring++;
  try {
    await bd.flush();
    const before = await bd.compactNow();
    const target = new Y.Doc();
    Y.applyUpdate(target, rows[0].data);
    bd.doc.transact(() => syncMap(bd.doc.getMap('objects'), target.getMap('objects')), { userId });
    target.destroy();
    await bd.flush();
    const after = await bd.compactNow({ restoredFrom: versionId });
    return { restoredFrom: versionId, version: after?.id ?? null, savedBefore: before?.id ?? null };
  } finally {
    bd.restoring--;
  }
}

type Access = (request: FastifyRequest, reply: FastifyReply, min: Role) => Promise<{ boardId: string; userId: string } | undefined>;

const versionId = z.string().regex(/^[1-9]\d{0,17}$/);
const listQuery = z.object({
  before: versionId.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

// Versions are for owners and editors only (spec, roles table).
export function registerHistoryRoutes(app: FastifyInstance, manager: DocManager, access: Access) {
  app.get('/api/boards/:id/versions', async (request, reply) => {
    const a = await access(request, reply, 'editor');
    if (!a) return;
    const q = listQuery.safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid input' });
    const { rows } = await pool.query(
      `select s.id, s.edited_at, s.object_count, s.restored_from,
              coalesce(json_agg(json_build_object('id', u.id, 'name', u.name) order by u.name)
                       filter (where u.id is not null), '[]') as authors
         from board_snapshots s
         left join users u on u.id = any(s.authors)
        where s.board_id = $1 and ($2::bigint is null or s.id < $2)
        group by s.id
        order by s.id desc
        limit $3`,
      [a.boardId, q.data.before ?? null, q.data.limit],
    );
    return {
      versions: rows.map((r) => ({
        id: String(r.id),
        createdAt: r.edited_at,
        objectCount: r.object_count,
        restoredFrom: r.restored_from === null ? null : String(r.restored_from),
        authors: r.authors,
      })),
    };
  });

  // save the current state as a version now (for example before a big change)
  app.post('/api/boards/:id/versions', async (request, reply) => {
    const a = await access(request, reply, 'editor');
    if (!a) return;
    const bd = await manager.get(a.boardId);
    try {
      await bd.flush();
      const v = await bd.compactNow();
      return { version: v?.id ?? null };
    } catch {
      return reply.code(500).send({ error: 'could not save' });
    } finally {
      manager.release(bd);
    }
  });

  app.get('/api/boards/:id/versions/:vid', async (request, reply) => {
    const a = await access(request, reply, 'editor');
    if (!a) return;
    const vid = versionId.safeParse((request.params as { vid: string }).vid);
    if (!vid.success) return reply.code(400).send({ error: 'invalid version id' });
    const { rows } = await pool.query(
      'select id, data, edited_at, restored_from from board_snapshots where id = $1 and board_id = $2',
      [vid.data, a.boardId],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'Version not found' });
    const doc = new Y.Doc();
    Y.applyUpdate(doc, rows[0].data);
    const objects = listObjects(doc);
    doc.destroy();
    return {
      id: String(rows[0].id),
      createdAt: rows[0].edited_at,
      restoredFrom: rows[0].restored_from === null ? null : String(rows[0].restored_from),
      objects,
    };
  });

  app.post('/api/boards/:id/versions/:vid/restore', async (request, reply) => {
    const a = await access(request, reply, 'editor');
    if (!a) return;
    const vid = versionId.safeParse((request.params as { vid: string }).vid);
    if (!vid.success) return reply.code(400).send({ error: 'invalid version id' });
    const bd = await manager.get(a.boardId);
    try {
      const r = await restoreVersion(bd, vid.data, a.userId);
      if (!r) return reply.code(404).send({ error: 'Version not found' });
      return r;
    } catch {
      return reply.code(500).send({ error: 'could not restore' });
    } finally {
      manager.release(bd);
    }
  });
}
