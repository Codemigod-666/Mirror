import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { signToken } from '../auth.js';
import { config } from '../config.js';
import { pool } from '../db.js';

const roles = ['owner', 'editor', 'commenter', 'viewer'] as const;

// Test hook. Not registered behind auth on purpose; it only exists when EVAL_MODE=1.
export async function evalRoutes(app: FastifyInstance) {
    app.post('/api/eval/session', async (_request, reply) => {
        if (!config.evalMode) return reply.code(404).send({ error: 'Not found' });

        const run = randomBytes(6).toString('hex');
        const hash = await bcrypt.hash(randomBytes(16).toString('hex'), 4);
        const client = await pool.connect();
        try {
            await client.query('begin');
            const ids: Record<string, string> = {};
            for (const role of roles) {
                const { rows } = await client.query(
                    'insert into users (email, name, password_hash) values ($1, $2, $3) returning id',
                    [`eval-${run}-${role}@eval.invalid`, `Eval ${role}`, hash],
                );
                ids[role] = rows[0].id;
            }
            const ws = await client.query(
                'insert into workspaces (name, owner_id) values ($1, $2) returning id',
                [`Eval ${run}`, ids.owner],
            );
            await client.query(
                `insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')`,
                [ws.rows[0].id, ids.owner],
            );
            const board = await client.query(
                'insert into boards (workspace_id, title, created_by) values ($1, $2, $3) returning id',
                [ws.rows[0].id, `Eval board ${run}`, ids.owner],
            );
            for (const role of roles) {
                await client.query(
                    'insert into board_members (board_id, user_id, role) values ($1, $2, $3)',
                    [board.rows[0].id, ids[role], role],
                );
            }
            await client.query('commit');
            return {
                board_id: board.rows[0].id,
                owner_token: signToken(ids.owner),
                editor_token: signToken(ids.editor),
                commenter_token: signToken(ids.commenter),
                viewer_token: signToken(ids.viewer),
            };
        } catch (e) {
            await client.query('rollback');
            throw e;
        } finally {
            client.release();
        }
    });
}
