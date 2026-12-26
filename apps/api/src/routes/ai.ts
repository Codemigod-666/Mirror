import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { auth } from '../auth.js';
import { config } from '../config.js';
import { pool, query } from '../db.js';
import { requireRole } from '../rbac.js';
import { notify } from './comments.js';

// AI jobs (decision 4): a row in ai_jobs is the queue. The ai-worker service does the work and asks the
// sync server to apply the result. These routes only create jobs and report their progress.
const objectId = z.string().min(1).max(64);
const jobBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('cluster'), noteIds: z.array(objectId).min(2).max(200) }),
  z.object({ kind: z.literal('diagram'), prompt: z.string().trim().min(3).max(1000) }),
  z.object({ kind: z.literal('summary') }),
  z.object({ kind: z.literal('critique') }),
]);

const jobColumns = `id, kind, input, status, progress, stage, error, result, user_id as "userId",
  created_at as "createdAt", finished_at as "finishedAt"`;
// limits count per UTC day
const today = `(now() at time zone 'UTC')::date`;

export async function aiRoutes(app: FastifyInstance) {
    app.addHook('preHandler', auth);

    // same rule as "Run the AI" in the spec: owners and editors
    app.post('/api/boards/:id/ai/jobs', { preHandler: requireRole('editor') }, async (request, reply) => {
        const { id } = request.params as { id: string };
        const body = jobBody.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: 'invalid input' });
        const data = body.data.kind === 'cluster' ? { ...body.data, noteIds: [...new Set(body.data.noteIds)] } : body.data;
        const { kind, ...input } = data;

        const client = await pool.connect();
        try {
            await client.query('begin');
            // one lock for every new job, so two requests at the same moment cannot both pass a limit
            await client.query(`select pg_advisory_xact_lock(hashtext('mirro_ai_limits'))`);
            // counted in ai_usage, not ai_jobs: jobs go away with their board, the count must not
            const { rows: [used] } = await client.query(
                `select coalesce(sum(runs) filter (where user_id = $1), 0)::int as user, coalesce(sum(runs), 0)::int as site
                   from ai_usage where day = ${today}`,
                [request.user.id],
            );
            if (used.user >= config.aiUserDailyLimit) {
                await client.query('rollback');
                return reply.code(429).send({ error: `You have used all ${config.aiUserDailyLimit} AI runs for today. Try again tomorrow.`, limit: 'user' });
            }
            if (used.site >= config.aiSiteDailyLimit) {
                await client.query('rollback');
                return reply.code(429).send({ error: 'The AI has reached its limit for today. Try again tomorrow.', limit: 'site' });
            }
            const { rows } = await client.query(
                `insert into ai_jobs (board_id, user_id, kind, input) values ($1, $2, $3, $4) returning ${jobColumns}`,
                [id, request.user.id, kind, input],
            );
            await client.query(
                `insert into ai_usage (day, user_id, runs) values (${today}, $1, 1)
                 on conflict (day, user_id) do update set runs = ai_usage.runs + 1`,
                [request.user.id],
            );
            await client.query('commit');
            return reply.code(202).send({ job: rows[0] });
        } catch (e) {
            await client.query('rollback').catch(() => {});
            throw e;
        } finally {
            client.release();
        }
    });

    // every member sees the progress, so a running job shows for everyone on the board
    app.get('/api/boards/:id/ai/jobs', { preHandler: requireRole('viewer') }, async (request) => {
        const { id } = request.params as { id: string };
        const { rows } = await query(
            `select ${jobColumns} from ai_jobs where board_id = $1 order by created_at desc limit 20`,
            [id],
        );
        const { rows: [used] } = await query(
            `select coalesce(sum(runs) filter (where user_id = $1), 0)::int as user, coalesce(sum(runs), 0)::int as site
               from ai_usage where day = ${today}`,
            [request.user.id],
        );
        // how many runs this person can still start today
        const left = Math.max(0, Math.min(config.aiUserDailyLimit - used.user, config.aiSiteDailyLimit - used.site));
        return { jobs: rows, left };
    });

    app.get('/api/boards/:id/ai/jobs/:jobId', { preHandler: requireRole('viewer') }, async (request, reply) => {
        const { id, jobId } = request.params as { id: string; jobId: string };
        const job = z.uuid().safeParse(jobId);
        if (!job.success) return reply.code(404).send({ error: 'Job not found' });
        const { rows } = await query(`select ${jobColumns} from ai_jobs where id = $1 and board_id = $2`, [job.data, id]);
        if (!rows[0]) return reply.code(404).send({ error: 'Job not found' });
        return { job: rows[0] };
    });

    // Takes the comments of a critique back. Comments that people answered stay, like edited AI shapes do.
    // (The other kinds change the board itself; the sync server undoes those.)
    app.post('/api/boards/:id/ai/jobs/:jobId/undo', { preHandler: requireRole('editor') }, async (request, reply) => {
        const { id, jobId } = request.params as { id: string; jobId: string };
        const job = z.uuid().safeParse(jobId);
        if (!job.success) return reply.code(404).send({ error: 'Job not found' });
        const client = await pool.connect();
        try {
            await client.query('begin');
            const { rows: [found] } = await client.query(
                `select result from ai_jobs where id = $1 and board_id = $2 and kind = 'critique' and status = 'done' for update`,
                [job.data, id],
            );
            if (!found || found.result?.undone) {
                await client.query('rollback');
                return found ? reply.code(409).send({ error: 'This was already undone.' }) : reply.code(404).send({ error: 'Job not found' });
            }
            // the lock makes a reply that is being written right now finish first, so it is counted below
            const { rows: own } = await client.query('select id from comments where ai_job_id = $1 and deleted_at is null for update', [job.data]);
            const { rows: gone } = await client.query(
                `update comments c set deleted_at = now(), body = ''
                  where c.ai_job_id = $1 and c.deleted_at is null
                    and not exists (select 1 from comments r where r.parent_id = c.id and r.deleted_at is null)
                  returning c.id`,
                [job.data],
            );
            for (const c of gone) await notify(client, { type: 'comment.deleted', boardId: id, commentId: c.id });
            await client.query(`update ai_jobs set result = result || '{"undone": true}', updated_at = now() where id = $1`, [job.data]);
            await client.query('commit');
            return { removed: gone.length, kept: own.length - gone.length };
        } catch (e) {
            await client.query('rollback').catch(() => {});
            throw e;
        } finally {
            client.release();
        }
    });
}
