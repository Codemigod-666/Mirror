import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { auth } from '../auth.js';
import { pool, query } from '../db.js';
import { rank, requireRole } from '../rbac.js';

// The sync server listens on this channel and pushes the change to everyone who has the board open.
// The payload only carries ids (NOTIFY payloads are limited to 8000 bytes); the sync server reads the comment itself.
export const COMMENTS_CHANNEL = 'mirro_comments';
export type CommentEvent = { type: 'comment.created' | 'comment.deleted'; boardId: string; commentId: string };

const MAX_MENTIONS = 20;

// Postgres text cannot hold a NUL character, so it is refused here as bad input instead of failing in the database
const noNul = (s: string) => !s.includes('\u0000');
const objectId = z.string().min(1).max(64).refine(noNul);
const createBody = z.object({
    objectId: objectId.optional(),
    parentId: z.uuid().optional(),
    body: z.string().trim().min(1).max(5000).refine(noNul),
    mentions: z.array(z.uuid()).max(MAX_MENTIONS).optional(),
}).refine((b) => b.objectId !== undefined || b.parentId !== undefined, 'objectId or parentId is required');
const listQuery = z.object({ objectId: objectId.optional() });
const commentParams = z.object({ id: z.uuid(), commentId: z.uuid() });
const notificationParams = z.object({ id: z.uuid() });
const notificationQuery = z.object({
    unread: z.enum(['true', 'false']).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
});

// Same shape everywhere a comment is returned (the sync server has a copy of this query).
export const COMMENT_SQL = `
    select c.id, c.board_id as "boardId", c.object_id as "objectId", c.parent_id as "parentId",
           json_build_object('id', u.id, 'name', u.name) as author,
           case when c.deleted_at is null then c.body else '' end as body,
           c.deleted_at is not null as deleted, c.created_at as "createdAt", c.by_ai as ai,
           coalesce((select json_agg(json_build_object('userId', m.id, 'name', m.name) order by m.name)
                     from notifications n join users m on m.id = n.user_id
                     where n.comment_id = c.id), '[]'::json) as mentions
    from comments c join users u on u.id = c.author_id`;

// true while the notification's owner can still open its board (board role or workspace role)
const CAN_OPEN_SQL = `exists (
    select 1 from boards b
    left join board_members bm on bm.board_id = b.id and bm.user_id = n.user_id
    left join workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = n.user_id
    where b.id = n.board_id and coalesce(bm.role, wm.role) is not null)`;

export async function commentRoutes(app: FastifyInstance) {
    app.addHook('preHandler', auth);

    // every role can read; deleted comments are kept only while they still have replies
    app.get('/api/boards/:id/comments', { preHandler: requireRole('viewer') }, async (request, reply) => {
        const { id } = request.params as { id: string };
        const q = listQuery.safeParse(request.query);
        if (!q.success) return reply.code(400).send({ error: 'invalid input' });
        const { rows } = await query(
            `${COMMENT_SQL}
             where c.board_id = $1 and ($2::text is null or c.object_id = $2)
               and (c.deleted_at is null
                    or exists (select 1 from comments r where r.parent_id = c.id and r.deleted_at is null))
             order by c.created_at, c.id`,
            [id, q.data.objectId ?? null],
        );
        return { comments: rows };
    });

    // commenters and above. A mention of someone who cannot open the board is dropped, not refused:
    // the comment is still saved, and that person gets nothing.
    app.post('/api/boards/:id/comments', { preHandler: requireRole('commenter') }, async (request, reply) => {
        const { id } = request.params as { id: string };
        const body = createBody.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: 'invalid input' });
        const { parentId, mentions = [] } = body.data;
        let objectId = body.data.objectId;

        const client = await pool.connect();
        try {
            await client.query('begin');
            let rootId: string | null = null;
            if (parentId) {
                // a reply to a reply joins the same thread; the thread is always about the parent's object
                const parent = await client.query(
                    `select coalesce(p.parent_id, p.id) as root, r.object_id, r.deleted_at
                     from comments p join comments r on r.id = coalesce(p.parent_id, p.id)
                     where p.id = $1 and p.board_id = $2 and p.deleted_at is null
                     for share of r`,
                    [parentId, id],
                );
                const p = parent.rows[0];
                if (!p || p.deleted_at) {
                    await client.query('rollback');
                    return reply.code(404).send({ error: 'comment not found' });
                }
                if (objectId !== undefined && objectId !== p.object_id) {
                    await client.query('rollback');
                    return reply.code(400).send({ error: 'a reply must be on the same object as its comment' });
                }
                rootId = p.root;
                objectId = p.object_id as string;
            }

            const saved = await client.query(
                `insert into comments (board_id, object_id, parent_id, author_id, body)
                 values ($1, $2, $3, $4, $5) returning id`,
                [id, objectId, rootId, request.user.id, body.data.body],
            );
            const commentId: string = saved.rows[0].id;

            // only people who can open the board right now, never the author
            await client.query(
                `insert into notifications (user_id, board_id, comment_id)
                 select u.id, b.id, $3
                 from boards b
                 join users u on u.id = any($2::uuid[])
                 left join board_members bm on bm.board_id = b.id and bm.user_id = u.id
                 left join workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = u.id
                 where b.id = $1 and u.id <> $4 and coalesce(bm.role, wm.role) is not null
                 on conflict do nothing`,
                [id, [...new Set(mentions)], commentId, request.user.id],
            );
            await notify(client, { type: 'comment.created', boardId: id, commentId });
            await client.query('commit');

            const { rows } = await query(`${COMMENT_SQL} where c.id = $1`, [commentId]);
            return reply.code(201).send({ comment: rows[0] });
        } catch (e) {
            await client.query('rollback');
            throw e;
        } finally {
            client.release();
        }
    });

    // the author (while still a commenter or above) or a board owner
    app.delete('/api/boards/:id/comments/:commentId', { preHandler: requireRole('commenter') }, async (request, reply) => {
        const params = commentParams.safeParse(request.params);
        if (!params.success) return reply.code(400).send({ error: 'invalid input' });
        const { id, commentId } = params.data;

        const client = await pool.connect();
        try {
            await client.query('begin');
            const found = await client.query(
                'select author_id from comments where id = $1 and board_id = $2 and deleted_at is null for update',
                [commentId, id],
            );
            const c = found.rows[0];
            if (!c) {
                await client.query('rollback');
                return reply.code(404).send({ error: 'comment not found' });
            }
            if (c.author_id !== request.user.id && rank[request.boardRole] < rank.owner) {
                await client.query('rollback');
                return reply.code(403).send({ error: 'Forbidden' });
            }
            await client.query(`update comments set deleted_at = now(), body = '' where id = $1`, [commentId]);
            await client.query('delete from notifications where comment_id = $1', [commentId]);
            await notify(client, { type: 'comment.deleted', boardId: id, commentId });
            await client.query('commit');
            return reply.code(204).send();
        } catch (e) {
            await client.query('rollback');
            throw e;
        } finally {
            client.release();
        }
    });

    // Only the mentioned person sees their notifications, and only for boards they can still open.
    app.get('/api/notifications', async (request, reply) => {
        const q = notificationQuery.safeParse(request.query);
        if (!q.success) return reply.code(400).send({ error: 'invalid input' });
        const { rows } = await query(
            `select n.id, n.read_at is not null as read, n.created_at as "createdAt",
                    n.board_id as "boardId", b.title as "boardTitle",
                    c.id as "commentId", c.object_id as "objectId", c.parent_id as "parentId",
                    json_build_object('id', u.id, 'name', u.name) as author, left(c.body, 140) as excerpt
             from notifications n
             join comments c on c.id = n.comment_id
             join boards b on b.id = n.board_id
             join users u on u.id = c.author_id
             where n.user_id = $1 and c.deleted_at is null and ${CAN_OPEN_SQL}
               and (not $2::boolean or n.read_at is null)
             order by n.created_at desc, n.id
             limit $3`,
            [request.user.id, q.data.unread === 'true', q.data.limit],
        );
        return { notifications: rows, unread: await unreadCount(request.user.id) };
    });

    app.get('/api/notifications/unread-count', async (request) => ({ unread: await unreadCount(request.user.id) }));

    app.post('/api/notifications/:id/read', async (request, reply) => {
        const params = notificationParams.safeParse(request.params);
        if (!params.success) return reply.code(400).send({ error: 'invalid input' });
        const { rowCount } = await query(
            `update notifications n set read_at = coalesce(n.read_at, now())
             where n.id = $1 and n.user_id = $2 and ${CAN_OPEN_SQL}`,
            [params.data.id, request.user.id],
        );
        if (!rowCount) return reply.code(404).send({ error: 'notification not found' });
        return reply.code(204).send();
    });

    app.post('/api/notifications/read-all', async (request) => {
        const { rowCount } = await query(
            `update notifications n set read_at = now()
             where n.user_id = $1 and n.read_at is null and ${CAN_OPEN_SQL}`,
            [request.user.id],
        );
        return { updated: rowCount ?? 0 };
    });
}

async function unreadCount(userId: string): Promise<number> {
    const { rows } = await query(
        `select count(*)::int as n from notifications n join comments c on c.id = n.comment_id
         where n.user_id = $1 and n.read_at is null and c.deleted_at is null and ${CAN_OPEN_SQL}`,
        [userId],
    );
    return rows[0].n;
}

// sent when the transaction commits, so nobody hears about a comment that was rolled back
export async function notify(client: { query: (text: string, params: unknown[]) => Promise<unknown> }, event: CommentEvent) {
    await client.query('select pg_notify($1, $2)', [COMMENTS_CHANNEL, JSON.stringify(event)]);
}
