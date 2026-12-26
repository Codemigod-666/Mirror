import pg from 'pg';
import * as encoding from 'lib0/encoding';
import { z } from 'zod';
import { config, pool } from './config.js';

// Live comments (decision 9). The API saves a comment in Postgres and sends NOTIFY on this channel
// in the same transaction. Every sync server LISTENs, so this also works with two sync servers.
export const COMMENTS_CHANNEL = 'mirro_comments';
// Our own message type on the board's WebSocket, next to Yjs sync (0) and awareness (1).
// Body: one var-string with JSON, {type: 'comment.created', comment} or {type: 'comment.deleted', boardId, commentId}.
export const MSG_COMMENT = 100;
// shown in pg_stat_activity, so the listener connection is easy to find
export const LISTENER_NAME = 'mirro-comment-listener';
const PING_TIMEOUT_MS = 5_000;

const eventSchema = z.object({
  type: z.enum(['comment.created', 'comment.deleted']),
  boardId: z.uuid(),
  commentId: z.uuid(),
});

// copy of COMMENT_SQL in apps/api/src/routes/comments.ts, so live and listed comments look the same
const COMMENT_SQL = `
    select c.id, c.board_id as "boardId", c.object_id as "objectId", c.parent_id as "parentId",
           json_build_object('id', u.id, 'name', u.name) as author,
           case when c.deleted_at is null then c.body else '' end as body,
           c.deleted_at is not null as deleted, c.created_at as "createdAt", c.by_ai as ai,
           coalesce((select json_agg(json_build_object('userId', m.id, 'name', m.name) order by m.name)
                     from notifications n join users m on m.id = n.user_id
                     where n.comment_id = c.id), '[]'::json) as mentions
    from comments c join users u on u.id = c.author_id`;

export interface Listener {
  userId: string;
  send(data: Uint8Array): void;
}

export class CommentRelay {
  private boards = new Map<string, Set<Listener>>();
  private client: pg.Client | null = null;
  private stopped = false;
  private retryTimer: NodeJS.Timeout | null = null;
  private retryMs = 500;
  // events are handled one at a time, so a "deleted" never overtakes its "created"
  private queue: Promise<void> = Promise.resolve();

  add(boardId: string, l: Listener) {
    let set = this.boards.get(boardId);
    if (!set) this.boards.set(boardId, (set = new Set()));
    set.add(l);
  }

  remove(boardId: string, l: Listener) {
    const set = this.boards.get(boardId);
    if (!set) return;
    set.delete(l);
    if (set.size === 0) this.boards.delete(boardId);
  }

  async start() {
    this.stopped = false;
    await this.connect();
  }

  private async connect() {
    if (this.stopped) return;
    // keepAlive and the ping notice a connection that dies without a close (network drop, paused host)
    const client = new pg.Client({
      connectionString: config.databaseUrl,
      application_name: LISTENER_NAME,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    });
    let ping: NodeJS.Timeout | null = null;
    const lost = () => {
      if (ping) clearInterval(ping);
      if (this.client !== client) return;
      this.client = null;
      client.end().catch(() => {});
      this.retry();
    };
    client.on('error', (err) => {
      console.error('comment listener lost the database:', err.message);
      lost();
    });
    client.on('end', lost);
    client.on('notification', (msg) => {
      if (msg.channel !== COMMENTS_CHANNEL || !msg.payload) return;
      const payload = msg.payload;
      this.queue = this.queue.then(() => this.deliver(payload)).catch((err) => {
        console.error('could not deliver a comment:', err instanceof Error ? err.message : err);
      });
    });
    this.client = client;
    try {
      await client.connect();
      await client.query(`listen ${COMMENTS_CHANNEL}`);
      this.retryMs = 500;
      ping = setInterval(() => {
        let timer: NodeJS.Timeout | undefined;
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('ping timed out')), PING_TIMEOUT_MS);
        });
        Promise.race([client.query('select 1'), timeout])
          .catch((err) => {
            console.error('comment listener lost the database:', err instanceof Error ? err.message : err);
            lost();
          })
          .finally(() => clearTimeout(timer));
      }, config.listenerPingMs);
      ping.unref();
    } catch {
      lost();
    }
  }

  // the database came back: listen again. Comments sent while it was down are not replayed live;
  // they are still saved, and the list endpoint returns them.
  private retry() {
    if (this.stopped || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, this.retryMs);
    this.retryTimer.unref();
    this.retryMs = Math.min(this.retryMs * 2, 10_000);
  }

  private async deliver(payload: string) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    const ev = eventSchema.safeParse(parsed);
    if (!ev.success) return;
    const listeners = this.boards.get(ev.data.boardId);
    if (!listeners || listeners.size === 0) return;

    let message: unknown;
    if (ev.data.type === 'comment.created') {
      const { rows } = await pool.query(`${COMMENT_SQL} where c.id = $1 and c.board_id = $2`, [ev.data.commentId, ev.data.boardId]);
      if (!rows[0]) return;
      message = { type: ev.data.type, comment: rows[0] };
    } else {
      message = ev.data;
    }

    // check access now, not at the last role re-check, so someone removed a moment ago gets nothing
    const targets = [...listeners];
    const { rows } = await pool.query(
      `select u.id from boards b
         cross join unnest($2::uuid[]) as u(id)
         left join board_members bm on bm.board_id = b.id and bm.user_id = u.id
         left join workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = u.id
        where b.id = $1 and coalesce(bm.role, wm.role) is not null`,
      [ev.data.boardId, [...new Set(targets.map((t) => t.userId))]],
    );
    const allowed = new Set(rows.map((r) => r.id as string));

    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_COMMENT);
    encoding.writeVarString(enc, JSON.stringify(message));
    const data = encoding.toUint8Array(enc);
    for (const t of targets) if (allowed.has(t.userId)) t.send(data);
  }

  async stop() {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const c = this.client;
    this.client = null;
    if (c) await c.end().catch(() => {});
    await this.queue;
    this.boards.clear();
  }
}
