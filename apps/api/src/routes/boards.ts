import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { auth } from '../auth.js';
import { query } from '../db.js';
import { randomBytes } from 'node:crypto'; 
import { getBoardRole, rank, requireRole, type Role } from '../rbac.js';

const renameBody = z.object({
    title: z.string().trim().min(1).max(100)
});
const shareBody = z.object({
    role: z.enum(['editor', 'commenter', 'viewer']),
    expiresInHours: z.number().int().min(1).max(8760).optional(),
});
const tokenParams = z.object({ token: z.string().min(10).max(100) });

export async function boardRoutes(app: FastifyInstance) {
    app.addHook('preHandler', auth); // runs first: who are you? 

    // owner makes a link that grants editor, commenter or viewer
    app.post('/api/boards/:id/share', {preHandler: requireRole('owner')}, async (request, reply) => {
        const { id } = request.params as {id: string};
        const body = shareBody.safeParse(request.body);
        if (!body.success) return reply.code(400).send({error: 'invalid input'});

        const token = randomBytes(32).toString('base64url');
        const { rows } = await query(
            `insert into share_links (token, board_id, role, created_by, expires_at)
             values ($1, $2, $3, $4, case when $5::int is null then null else now() + make_interval(hours => $5::int) end)
             returning id, role, expires_at`,
            [token, id, body.data.role, request.user.id, body.data.expiresInHours ?? null],
        );
        return reply.code(201).send({id: rows[0].id, token, role: rows[0].role, expiresAt: rows[0].expires_at});
    });

    // any logged-in user can join; it never lowers a role they already have
    app.post('/api/share/:token/join', async (request, reply) => {
        const params = tokenParams.safeParse(request.params);
        if (!params.success) return reply.code(400).send({error: 'invalid input'});

        const link = await query(
            `select board_id, role from share_links
             where token = $1 and (expires_at is null or expires_at > now())`,
            [params.data.token],
        );
        if (!link.rows[0]) return reply.code(404).send({error: 'Link not found'});

        const boardId: string = link.rows[0].board_id;
        const linkRole: Role = link.rows[0].role;
        const current = await getBoardRole(request.user.id, boardId);
        if (current && rank[current] >= rank[linkRole]) {
            return {boardId, role: current, changed: false};
        }
        // the database itself refuses to lower a role, so overlapping joins cannot race
        const saved = await query(
            `insert into board_members (board_id, user_id, role) values ($1, $2, $3)
             on conflict (board_id, user_id) do update set role = case
                 when array_position(array['viewer','commenter','editor','owner'], excluded.role)
                    > array_position(array['viewer','commenter','editor','owner'], board_members.role)
                 then excluded.role else board_members.role end
             returning role`,
            [boardId, request.user.id, linkRole],
        );
        const role: Role = saved.rows[0].role;
        return {boardId, role, changed: !current || rank[role] > rank[current]};
    });

    // boards reached only through a board role (e.g. a share link), not through a workspace membership
    app.get('/api/boards/shared', async (request) => {
        const { rows } = await query(
            `select b.id, b.title, bm.role, w.name as "workspaceName"
             from board_members bm
             join boards b on b.id = bm.board_id
             join workspaces w on w.id = b.workspace_id
             where bm.user_id = $1
               and not exists (select 1 from workspace_members wm
                               where wm.workspace_id = b.workspace_id and wm.user_id = $1)
             order by b.created_at desc`,
            [request.user.id],
        );
        return { boards: rows };
    });

    // any role can read
    app.get('/api/boards/:id', {preHandler: requireRole('viewer')}, async (request) => {
        const {id} = request.params as {id: string}; 
        const {rows} = await query ( 
            `select id, workspace_id, title from boards where id = $1`, [id]
        ); 
        return {board: {...rows[0],  role: request.boardRole}};
    });

    // editor and owner can change it 
    app.patch('/api/boards/:id', {preHandler: requireRole('editor')}, async (request, reply) => {
        const { id } = request.params as {id: string}; 
        const body = renameBody.safeParse(request.body); 
        if (!body.success) return reply.code(400).send({error: 'invalid input'});
        
        const { rows } = await query(
            'update boards set title = $1 where id = $2 returning id, workspace_id, title',
            [body.data.title, id],
        );

        return {board: {...rows[0], role: request.boardRole}};

    })
}