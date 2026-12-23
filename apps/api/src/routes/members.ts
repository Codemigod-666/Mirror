import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { auth } from '../auth.js';
import { pool, query } from '../db.js';

const roleEnum = z.enum(['owner', 'editor', 'commenter', 'viewer']);
const wsParams = z.object({ id: z.uuid() });
const memberParams = z.object({ id: z.uuid(), userId: z.uuid() });
const inviteBody = z.object({ email: z.email().toLowerCase(), role: roleEnum });
const roleBody = z.object({ role: roleEnum });

async function workspaceRole(workspaceId: string, userId: string): Promise<string | null> {
    const { rows } = await query(
        'select role from workspace_members where workspace_id = $1 and user_id = $2',
        [workspaceId, userId],
    );
    return rows[0]?.role ?? null;
}

// 404 if the caller is not a member, 403 if they are not an owner
async function requireWorkspaceOwner(workspaceId: string, userId: string, reply: FastifyReply) {
    const role = await workspaceRole(workspaceId, userId);
    if (!role) { reply.code(404).send({ error: 'workspace not found' }); return false; }
    if (role !== 'owner') { reply.code(403).send({ error: 'Forbidden' }); return false; }
    return true;
}

export async function memberRoutes(app: FastifyInstance) {
    app.addHook('preHandler', auth);

    app.get('/api/workspaces/:id/members', async (request, reply) => {
        const params = wsParams.safeParse(request.params);
        if (!params.success) return reply.code(400).send({ error: 'invalid input' });
        if (!(await workspaceRole(params.data.id, request.user.id))) {
            return reply.code(404).send({ error: 'workspace not found' });
        }
        const { rows } = await query(
            `select u.id as "userId", u.email, u.name, m.role
             from workspace_members m join users u on u.id = m.user_id
             where m.workspace_id = $1 order by u.created_at`,
            [params.data.id],
        );
        return { members: rows };
    });

    app.get('/api/workspaces/:id/boards', async (request, reply) => {
        const params = wsParams.safeParse(request.params);
        if (!params.success) return reply.code(400).send({ error: 'invalid input' });
        const wsRole = await workspaceRole(params.data.id, request.user.id);
        if (!wsRole) return reply.code(404).send({ error: 'workspace not found' });
        const { rows } = await query(
            `select b.id, b.title, coalesce(bm.role, $2) as role
             from boards b left join board_members bm on bm.board_id = b.id and bm.user_id = $3
             where b.workspace_id = $1 order by b.created_at`,
            [params.data.id, wsRole, request.user.id],
        );
        return { boards: rows };
    });

    app.post('/api/workspaces/:id/members', async (request, reply) => {
        const params = wsParams.safeParse(request.params);
        const body = inviteBody.safeParse(request.body);
        if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid input' });
        if (!(await requireWorkspaceOwner(params.data.id, request.user.id, reply))) return;

        const user = await query('select id, email, name from users where email = $1', [body.data.email]);
        if (!user.rows[0]) return reply.code(404).send({ error: 'user not found' });
        try {
            await query(
                'insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)',
                [params.data.id, user.rows[0].id, body.data.role],
            );
        } catch (e: any) {
            if (e.code === '23505') return reply.code(409).send({ error: 'already a member' });
            throw e;
        }
        return reply.code(201).send({
            member: { userId: user.rows[0].id, email: user.rows[0].email, name: user.rows[0].name, role: body.data.role },
        });
    });

    app.patch('/api/workspaces/:id/members/:userId', async (request, reply) => {
        const params = memberParams.safeParse(request.params);
        const body = roleBody.safeParse(request.body);
        if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid input' });
        return changeMember(request.user.id, params.data.id, params.data.userId, body.data.role, reply);
    });

    app.delete('/api/workspaces/:id/members/:userId', async (request, reply) => {
        const params = memberParams.safeParse(request.params);
        if (!params.success) return reply.code(400).send({ error: 'invalid input' });
        return changeMember(request.user.id, params.data.id, params.data.userId, null, reply);
    });
}

// newRole null means remove. One transaction, with the workspace row locked so two owners
// cannot demote each other at the same moment and leave the workspace without an owner.
async function changeMember(callerId: string, workspaceId: string, targetId: string, newRole: string | null, reply: FastifyReply) {
    const client = await pool.connect();
    try {
        await client.query('begin');
        await client.query('select id from workspaces where id = $1 for update', [workspaceId]);
        const caller = await client.query(
            'select role from workspace_members where workspace_id = $1 and user_id = $2',
            [workspaceId, callerId],
        );
        if (!caller.rows[0]) { await client.query('rollback'); return reply.code(404).send({ error: 'workspace not found' }); }
        if (caller.rows[0].role !== 'owner') { await client.query('rollback'); return reply.code(403).send({ error: 'Forbidden' }); }

        const target = await client.query(
            'select role from workspace_members where workspace_id = $1 and user_id = $2',
            [workspaceId, targetId],
        );
        if (!target.rows[0]) { await client.query('rollback'); return reply.code(404).send({ error: 'member not found' }); }

        if (target.rows[0].role === 'owner' && newRole !== 'owner') {
            const owners = await client.query(
                `select count(*)::int as n from workspace_members where workspace_id = $1 and role = 'owner'`,
                [workspaceId],
            );
            if (owners.rows[0].n <= 1) {
                await client.query('rollback');
                return reply.code(409).send({ error: 'a workspace must keep at least one owner' });
            }
        }

        if (newRole === null) {
            await client.query('delete from workspace_members where workspace_id = $1 and user_id = $2', [workspaceId, targetId]);
            await client.query(
                `delete from board_members where user_id = $2
                 and board_id in (select id from boards where workspace_id = $1)`,
                [workspaceId, targetId],
            );
            await client.query('commit');
            return reply.code(204).send();
        }
        await client.query(
            'update workspace_members set role = $3 where workspace_id = $1 and user_id = $2',
            [workspaceId, targetId, newRole],
        );
        await client.query('commit');
        return { member: { userId: targetId, role: newRole } };
    } catch (e) {
        await client.query('rollback');
        throw e;
    } finally {
        client.release();
    }
}
