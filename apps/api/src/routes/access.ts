import type { FastifyInstance, FastifyReply } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { auth } from '../auth.js';
import { pool, query } from '../db.js';
import { rank, requireRole, type Role } from '../rbac.js';

const memberParams = z.object({ id: z.uuid(), userId: z.uuid() });
const linkParams = z.object({ id: z.uuid(), linkId: z.uuid() });
const roleBody = z.object({ role: z.enum(['owner', 'editor', 'commenter', 'viewer']) });

type Person = { userId: string; name: string; email: string; boardRole: Role | null; workspaceRole: Role | null; role: Role };

// Everyone who can open the board: workspace members plus people with a board role (guests).
// The board role wins over the workspace role, the same rule as getBoardRole.
const PEOPLE_SQL = `
    with b as (select id, workspace_id from boards where id = $1),
    people as (
        select user_id from board_members where board_id = $1
        union
        select wm.user_id from workspace_members wm join b on wm.workspace_id = b.workspace_id
    )
    select u.id as "userId", u.name, u.email,
           bm.role as "boardRole", wm.role as "workspaceRole", coalesce(bm.role, wm.role) as role
    from people p
    join users u on u.id = p.user_id
    cross join b
    left join board_members bm on bm.board_id = b.id and bm.user_id = u.id
    left join workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = u.id`;

async function people(db: pg.Pool | pg.PoolClient, boardId: string): Promise<Person[]> {
    const { rows } = await db.query<Person>(PEOPLE_SQL, [boardId]);
    return rows;
}

const view = (p: Person, withEmail: boolean) => ({
    userId: p.userId,
    name: p.name,
    ...(withEmail ? { email: p.email } : {}),
    role: p.role,
    boardRole: p.boardRole,
    workspaceRole: p.workspaceRole,
    guest: p.workspaceRole === null,
});

export async function accessRoutes(app: FastifyInstance) {
    app.addHook('preHandler', auth);

    // any role can read the list (comments use it for mentions); only owners see emails
    app.get('/api/boards/:id/members', { preHandler: requireRole('viewer') }, async (request) => {
        const { id } = request.params as { id: string };
        const isOwner = request.boardRole === 'owner';
        const list = (await people(pool, id))
            .sort((a, b) => rank[b.role] - rank[a.role] || a.name.localeCompare(b.name));
        return { members: list.map((p) => view(p, isOwner)) };
    });

    app.patch('/api/boards/:id/members/:userId', async (request, reply) => {
        const params = memberParams.safeParse(request.params);
        const body = roleBody.safeParse(request.body);
        if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid input' });
        return changeBoardRole(request.user.id, params.data.id, params.data.userId, body.data.role, reply);
    });

    // removes the board role: a guest loses access, a workspace member falls back to the workspace role
    app.delete('/api/boards/:id/members/:userId', async (request, reply) => {
        const params = memberParams.safeParse(request.params);
        if (!params.success) return reply.code(400).send({ error: 'invalid input' });
        return changeBoardRole(request.user.id, params.data.id, params.data.userId, null, reply);
    });

    app.get('/api/boards/:id/share', { preHandler: requireRole('owner') }, async (request) => {
        const { id } = request.params as { id: string };
        const { rows } = await query(
            `select l.id, l.token, l.role, l.created_at as "createdAt", l.expires_at as "expiresAt",
                    (l.expires_at is not null and l.expires_at <= now()) as expired, u.name as "createdBy"
             from share_links l join users u on u.id = l.created_by
             where l.board_id = $1 order by l.created_at desc`,
            [id],
        );
        return { links: rows };
    });

    app.delete('/api/boards/:id/share/:linkId', { preHandler: requireRole('owner') }, async (request, reply) => {
        const params = linkParams.safeParse(request.params);
        if (!params.success) return reply.code(400).send({ error: 'invalid input' });
        const { rowCount } = await query(
            'delete from share_links where id = $1 and board_id = $2',
            [params.data.linkId, params.data.id],
        );
        if (!rowCount) return reply.code(404).send({ error: 'link not found' });
        return reply.code(204).send();
    });
}

// newRole null means remove the board role. One transaction with the board row locked, so two
// owners cannot demote each other at the same moment and leave the board without an owner.
async function changeBoardRole(callerId: string, boardId: string, targetId: string, newRole: Role | null, reply: FastifyReply) {
    const client = await pool.connect();
    const stop = async (code: number, error: string) => {
        await client.query('rollback');
        return reply.code(code).send({ error });
    };
    try {
        await client.query('begin');
        const board = await client.query('select id from boards where id = $1 for update', [boardId]);
        if (!board.rows[0]) return stop(404, 'Board not found');

        const all = await people(client, boardId);
        const caller = all.find((p) => p.userId === callerId);
        if (!caller) return stop(404, 'Board not found');
        if (caller.role !== 'owner') return stop(403, 'Forbidden');

        const target = all.find((p) => p.userId === targetId);
        if (!target) return stop(404, 'member not found');
        if (newRole === null && target.boardRole === null) {
            return stop(409, 'this person has access through the workspace; change it in the workspace members');
        }

        const after: Role | null = newRole ?? target.workspaceRole;
        if (target.role === 'owner' && after !== 'owner') {
            const owners = all.filter((p) => p.role === 'owner').length;
            if (owners <= 1) return stop(409, 'a board must keep at least one owner');
        }

        if (newRole === null) {
            await client.query('delete from board_members where board_id = $1 and user_id = $2', [boardId, targetId]);
        } else {
            await client.query(
                `insert into board_members (board_id, user_id, role) values ($1, $2, $3)
                 on conflict (board_id, user_id) do update set role = excluded.role`,
                [boardId, targetId, newRole],
            );
        }
        await client.query('commit');
        if (after === null) return reply.code(204).send();
        return { member: { userId: targetId, role: after } };
    } catch (e) {
        await client.query('rollback');
        throw e;
    } finally {
        client.release();
    }
}
