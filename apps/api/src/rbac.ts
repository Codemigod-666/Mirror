import type { FastifyReply, FastifyRequest } from "fastify"; 
import {z} from 'zod';
import {query} from './db.js';



export const rank = {
    viewer: 1, 
    commenter: 2, 
    editor: 3, 
    owner: 4
} 

export type Role = keyof typeof rank;


declare module 'fastify' {
    interface FastifyRequest {
        boardRole: Role
    }
}

// the board role wins; otherwise use the workspace role; otherwise null 
export async function getBoardRole (userId: string, boardId: string): Promise<Role | null> {
    const {rows} = await query(
        `select coalesce(bm.role, wm.role) as role
        from boards b 
        left join board_members bm on bm.board_id = b.id and bm.user_id = $1
        left join workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = $1
        where b.id = $2`,
        [userId, boardId]
    ); 
    return rows[0]?.role ?? null;
} 

export const requireRole = (min: Role) => async (request: FastifyRequest, reply: FastifyReply) => {
    const id = z.uuid().safeParse((request.params as {id?: string}).id) 
    if (!id.success) return reply.code(400).send({error: 'invalid board id'}); 

    const role = await getBoardRole(request.user.id, id.data);
    if (!role) return reply.code(404).send({error: 'Board not found'});
    if (rank[role] < rank[min]) return reply.code(403).send({error: 'Forbidden'});
    request.boardRole = role;
}