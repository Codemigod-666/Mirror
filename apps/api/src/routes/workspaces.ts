import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { auth } from "../auth.js";
import { pool, query } from '../db.js';

const workspaceBody = z.object({
    name: z.string().trim().min(1).max(100),
});
const boardBody = z.object({
    title: z.string().trim().min(1).max(100)
});
const idParams = z.object({id: z.uuid()});

export async function workspaceRoutes(app: FastifyInstance) {
    app.addHook('preHandler', auth); // auth middleware
    // the above protectes every route in this file 

    app.post ('/api/workspaces', async (request, reply) => {
        const body = workspaceBody.safeParse(request.body); 
        if (!body.success) return reply.code(400).send({
            error: 'invalid input'
        });
         
        // borrow one connection from the pool so the whole transaction runs on it

        const client = await pool.connect(); 

        try {
            await client.query('begin'); 

            // create workspace with given name and user-id  
            const {rows} = await client.query(
                'insert into workspaces (name, owner_id) values ($1, $2) returning id , name',
                [body.data.name, request.user.id]
            );
            // add the owner of that workspace as a member role = owner for the given user_Id and workspace_id
            await client.query(
                `insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')`,
                [rows[0].id, request.user.id]
            ) 

            await client.query('commit'); // transactions commited 
            return reply.code(201).send({
                workspace: {...rows[0], role: 'owner'}
            });
            
        } catch (e) {
            await client.query('rollback');
            throw e;
        } finally {
            client.release();
        }
    }); 

    // get workspace info 
    app.get('/api/workspaces', async (request, reply) => {
        const { rows } = await query(
            `select w.id, w.name, m.role 
            from workspaces w join workspace_members m on m.workspace_id = w.id
            where m.user_id = $1 order by w.created_at`, 
            [request.user.id]
        );
        return {workspaces: rows}
    })


    app.post('/api/workspaces/:id/boards', async (request, reply) => {
        // 1. validate the url id and the body 
        const params = idParams.safeParse(request.params); 
        const body = boardBody.safeParse(request.body);
        if (!params.success || !body.success) {
            return reply.code(400).send({error:'invalid input'});
        } 
        const workspaceId = params.data.id;
        const userId = request.user.id;

        // 2. what is the caller's role in this workspace  ?
        const member = await query(
            'select role from workspace_members where workspace_id = $1 and user_id = $2',
            [workspaceId, userId],
        );

        const role = member.rows[0]?.role; 
        if (!role) return reply.code(404).send({error: 'workspace not found'}); 
        if (role !== 'owner' && role !== 'editor') return reply.code(403).send({error: 'Forbidden'}); 

        // create the board and it's owner together 
        const client = await pool.connect();
        try {
            await client.query('begin');
            const { rows } = await client.query(
                'insert into boards (workspace_id, title, created_by) values ($1, $2, $3) returning id, workspace_id, title', 
                [workspaceId, body.data.title, userId],
            );
            await client.query(
                `insert into board_members (board_id, user_id, role) values ($1, $2, 'owner')`,
                [rows[0].id, userId],
            ) 
            await client.query('commit');
            return reply.code(201).send({board: {...rows[0], role: 'owner'}});
        } catch (e) {
            await client.query('rollback');
            throw e;
        } finally {
            client.release();
        }
    });
}