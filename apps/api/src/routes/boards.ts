import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { auth } from '../auth.js';
import { query } from '../db.js';
import { randomBytes } from 'node:crypto'; 
import { getBoardRole, rank, requireRole, type Role } from '../rbac.js';

const renameBody = z.object({
    title: z.string().trim().min(1).max(100)
});

export async function boardRoutes(app: FastifyInstance) {
    app.addHook('preHandler', auth); // runs first: who are you? 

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