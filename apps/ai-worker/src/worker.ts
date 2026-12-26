import { OutOfLimit } from './backup.js';
import pg from 'pg';
import { config } from './config.js';
import type { AiProvider, AiTask } from './provider.js';
import { BadReply, checkReply, type CritiqueReply } from './reply.js';
import { clusterEdit, diagramEdit, freeSpot, summaryEdit, type BoardObject, type Edit } from './layout.js';

// Takes AI jobs from the ai_jobs table (decision 4), asks the provider, checks the reply, and hands the
// result to the sync server, which applies it as one edit (decision 5).
//
// Safe retries: the run id sent to the sync server is the job id, and the sync server ignores a run it has
// already applied. So a worker that stops after applying but before marking the job done can be replaced by
// another worker that runs the job again; the board still gets the result once.

export interface Job {
  id: string;
  board_id: string;
  user_id: string;
  kind: AiTask['kind'];
  input: { noteIds?: string[]; prompt?: string };
  attempts: number;
}

// a problem that trying again cannot fix
export class Permanent extends Error {}
// the sync server could not be reached or refused the result
class NotSaved extends Error {}
// the worker was stopped on purpose in the middle of a job (tests use it to act out a crash)
class Killed extends Error {}
// the heartbeat found that another worker owns the job now; this worker must not touch it or the board
class LeaseLost extends Error {}

export const MESSAGES = {
  noAnswer: 'The AI did not answer. The board was not changed.',
  outOfLimit: 'The AI has reached its limit for now. Wait a few minutes and try again. The board was not changed.',
  badReply: 'The AI gave an answer we could not use. The board was not changed.',
  notSaved: 'The AI result could not be added to the board. The board was not changed.',
  tooManyStops: 'The AI job stopped too many times. The board was not changed.',
};

export interface WorkerOptions {
  pool: pg.Pool;
  provider: AiProvider;
  syncUrl?: string;
  internalSecret?: string;
  leaseMs?: number;
  timeoutMs?: number;
  maxAttempts?: number;
  retryDelayMs?: number;
  pollMs?: number;
  // called after each step; used for logs and by tests
  onStep?: (job: Job, step: string) => void | Promise<void>;
}

// The design as the AI sees it: shapes with text under short ids, and the arrows between them.
function designOf(objects: BoardObject[]) {
  const shown = objects.filter((o) => o.type !== 'connector' && o.text?.trim()).slice(0, 150);
  const short = new Map(shown.map((o, i) => [o.id, `s${i + 1}`]));
  return {
    items: shown.map((o) => ({ id: short.get(o.id)!, type: o.type, text: o.text!.slice(0, 300) })),
    links: objects
      .filter((o) => o.type === 'connector' && short.has(o.fromId ?? '') && short.has(o.toId ?? ''))
      .slice(0, 200)
      .map((o) => ({ from: short.get(o.fromId!)!, to: short.get(o.toId!)!, text: (o.text ?? '').slice(0, 80) })),
    ids: new Map([...short].map(([id, s]) => [s, id])),
  };
}

export class Worker {
  private pool: pg.Pool;
  private provider: AiProvider;
  private o: Required<Omit<WorkerOptions, 'pool' | 'provider' | 'onStep'>>;
  private onStep?: WorkerOptions['onStep'];
  private stopped = false;
  private killed = false;
  private loop: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private abort = new AbortController();
  busy = 0;

  constructor(opts: WorkerOptions) {
    this.pool = opts.pool;
    this.provider = opts.provider;
    this.onStep = opts.onStep;
    this.o = {
      syncUrl: opts.syncUrl ?? config.syncUrl,
      internalSecret: opts.internalSecret ?? config.internalSecret,
      leaseMs: opts.leaseMs ?? config.leaseMs,
      timeoutMs: opts.timeoutMs ?? config.timeoutMs,
      maxAttempts: opts.maxAttempts ?? config.maxAttempts,
      retryDelayMs: opts.retryDelayMs ?? config.retryDelayMs,
      pollMs: opts.pollMs ?? config.pollMs,
    };
  }

  start() {
    this.loop ??= (async () => {
      while (!this.stopped) {
        let worked = false;
        try {
          worked = await this.runOnce();
        } catch (err) {
          console.error('ai-worker: job loop error:', (err as Error).message);
        }
        if (!worked && !this.stopped) {
          await new Promise<void>((r) => {
            this.wake = r;
            setTimeout(r, this.o.pollMs).unref();
          });
        }
      }
    })();
  }

  // Finishes the current job, then stops.
  async stop() {
    this.stopped = true;
    this.wake?.();
    await this.loop;
  }

  // Stops at once without writing anything more, like a crash. The job's lease runs out and another worker takes it.
  kill() {
    this.stopped = true;
    this.killed = true;
    this.abort.abort();
    this.wake?.();
  }

  // Claims and runs at most one job. Returns false when there was nothing to do.
  async runOnce(): Promise<boolean> {
    if (this.stopped) return false;
    const job = await this.claim();
    if (!job) return false;
    this.busy++;
    try {
      await this.process(job);
    } finally {
      this.busy--;
    }
    return true;
  }

  // A queued job that is due, or a running job whose worker stopped renewing its lease.
  private async claim(): Promise<Job | null> {
    const { rows } = await this.pool.query<Job>(
      `update ai_jobs set status = 'running', attempts = attempts + 1, stage = 'starting', progress = 5,
              locked_until = now() + $1 * interval '1 millisecond', updated_at = now()
        where id = (select id from ai_jobs
                     where (status = 'queued' and run_after <= now())
                        or (status = 'running' and locked_until < now())
                     order by created_at
                     for update skip locked
                     limit 1)
        returning id, board_id, user_id, kind, input, attempts`,
      [this.o.leaseMs],
    );
    return rows[0] ?? null;
  }

  // Every write is fenced by the attempt number: a worker whose job was taken over can no longer change it.
  private async update(job: Job, set: string, params: unknown[]) {
    if (this.killed) throw new Killed();
    const { rowCount } = await this.pool.query(
      `update ai_jobs set ${set}, updated_at = now() where id = $1 and attempts = $2 and status = 'running'`,
      [job.id, job.attempts, ...params],
    );
    return rowCount === 1;
  }

  private async step(job: Job, progress: number, stage: string) {
    const mine = await this.update(job, `progress = $3, stage = $4, locked_until = now() + $5 * interval '1 millisecond'`, [
      progress,
      stage,
      this.o.leaseMs,
    ]);
    if (!mine) throw new Killed();
    await this.onStep?.(job, stage);
    if (this.killed) throw new Killed();
  }

  private async process(job: Job) {
    // Keeps the lease while a slow AI call runs. If the fenced update finds no row, the lease was lost
    // (this worker was too slow and another one took the job): stop the AI call and never apply.
    const lost = new AbortController();
    const heartbeat = setInterval(() => {
      void this.update(job, `locked_until = now() + $3 * interval '1 millisecond'`, [this.o.leaseMs])
        .then((mine) => {
          if (!mine) lost.abort();
        })
        .catch(() => {});
    }, Math.max(50, this.o.leaseMs / 3));
    heartbeat.unref();
    try {
      if (job.attempts > this.o.maxAttempts) throw new Permanent(MESSAGES.tooManyStops);
      await this.step(job, 10, 'reading the board');
      const objects = await this.readBoard(job.board_id);
      const task = this.taskFor(job, objects);

      await this.step(job, 30, 'asking the AI');
      const raw = await this.ask(task, lost.signal);

      await this.step(job, 60, 'checking the answer');
      const checked = checkReply(task, raw);

      if (checked.kind === 'critique') {
        await this.step(job, 90, 'adding the comments');
        if (lost.signal.aborted) throw new LeaseLost();
        await this.saveComments(job, checked.reply, designOf(objects).ids);
        await this.onStep?.(job, 'applied');
        return;
      }

      await this.step(job, 80, 'placing the result');
      const edit = this.editFor(job, checked, objects);

      await this.step(job, 90, 'adding it to the board');
      if (lost.signal.aborted) throw new LeaseLost();
      const applied = await this.apply(job, edit);
      await this.step(job, 95, 'applied');

      await this.update(
        job,
        `status = 'done', progress = 100, stage = 'done', error = null, result = $3, finished_at = now(), locked_until = null`,
        [{ runId: job.id, created: Object.keys(applied.ids).length, moved: edit.update.length }],
      );
    } catch (err) {
      if (err instanceof Killed || this.killed) return;
      if (err instanceof LeaseLost || lost.signal.aborted) {
        console.error(`ai-worker: job ${job.id} attempt ${job.attempts} lost its lease; another worker has it`);
        return;
      }
      await this.fail(job, err).catch((e) => console.error('ai-worker: could not record a failure:', (e as Error).message));
    } finally {
      clearInterval(heartbeat);
    }
  }

  private async fail(job: Job, err: unknown) {
    const permanent = err instanceof Permanent;
    const message = permanent ? err.message : err instanceof BadReply ? MESSAGES.badReply : err instanceof OutOfLimit ? MESSAGES.outOfLimit : err instanceof NotSaved ? MESSAGES.notSaved : MESSAGES.noAnswer;
    console.error(`ai-worker: job ${job.id} attempt ${job.attempts} failed:`, (err as Error).message);
    if (!permanent && job.attempts < this.o.maxAttempts) {
      await this.update(
        job,
        `status = 'queued', stage = 'trying again', error = $3, locked_until = null,
         run_after = now() + $4 * interval '1 millisecond'`,
        [message, this.o.retryDelayMs * job.attempts],
      );
      return;
    }
    await this.update(job, `status = 'failed', stage = 'failed', error = $3, finished_at = now(), locked_until = null`, [message]);
  }

  private async readBoard(boardId: string): Promise<BoardObject[]> {
    const res = await this.internal('GET', `/internal/boards/${boardId}/objects`);
    if (!res.ok) throw new NotSaved(`reading the board failed with ${res.status}`);
    const body = (await res.json()) as { objects: Record<string, unknown>[] };
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    return body.objects.map((o) => ({
      id: String(o.id),
      type: String(o.type),
      x: num(o.x),
      y: num(o.y),
      w: num(o.w),
      h: num(o.h),
      text: typeof o.text === 'string' ? o.text : '',
      fromId: typeof o.fromId === 'string' ? o.fromId : undefined,
      toId: typeof o.toId === 'string' ? o.toId : undefined,
    }));
  }

  private taskFor(job: Job, objects: BoardObject[]): AiTask {
    if (job.kind === 'cluster') {
      const wanted = new Set(job.input.noteIds ?? []);
      const notes = objects.filter((o) => wanted.has(o.id) && o.type === 'sticky');
      if (notes.length < 2) throw new Permanent('Select at least two sticky notes to group. The board was not changed.');
      return { kind: 'cluster', notes: notes.map((n) => ({ id: n.id, text: n.text ?? '' })) };
    }
    if (job.kind === 'diagram') return { kind: 'diagram', prompt: String(job.input.prompt ?? '') };
    if (job.kind === 'critique') {
      const { items, links } = designOf(objects);
      if (items.length === 0) throw new Permanent('The board has no shapes with text to review. The board was not changed.');
      return { kind: 'critique', items, links };
    }
    const items = objects.filter((o) => o.type !== 'connector' && o.text?.trim()).map((o) => ({ type: o.type, text: o.text! }));
    if (items.length === 0) throw new Permanent('The board has no text to summarise. The board was not changed.');
    return { kind: 'summary', items: items.slice(0, 500) };
  }

  private async ask(task: AiTask, lost: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(this.o.timeoutMs);
    const signal = AbortSignal.any([timeout, this.abort.signal, lost]);
    return await new Promise<unknown>((resolve, reject) => {
      const onAbort = () =>
        reject(this.killed ? new Killed() : lost.aborted ? new LeaseLost() : new Error('the AI took too long'));
      signal.addEventListener('abort', onAbort, { once: true });
      this.provider.run(task, signal).then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  }

  // A critique's result is comments, which live in Postgres. They are saved in the same transaction that marks
  // the job done, so a job that runs twice still comments once.
  private async saveComments(job: Job, reply: CritiqueReply, ids: Map<string, string>) {
    if (this.killed) throw new Killed();
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      const { rowCount } = await client.query(
        `update ai_jobs set status = 'done', progress = 100, stage = 'done', error = null, result = $3, finished_at = now(),
                locked_until = null, updated_at = now()
          where id = $1 and attempts = $2 and status = 'running'`,
        [job.id, job.attempts, { comments: reply.comments.length }],
      );
      if (!rowCount) throw new LeaseLost();
      const { rows: [may] } = await client.query(
        `select coalesce(bm.role, wm.role) in ('owner', 'editor') as edit
           from boards b
           left join board_members bm on bm.board_id = b.id and bm.user_id = $2
           left join workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = $2
          where b.id = $1`,
        [job.board_id, job.user_id],
      );
      if (!may?.edit) throw new Permanent('You can no longer edit this board, so the AI comments were not added.');
      for (const c of reply.comments) {
        const { rows } = await client.query(
          `insert into comments (board_id, object_id, author_id, body, by_ai, ai_job_id, created_at)
           values ($1, $2, $3, $4, true, $5, clock_timestamp()) returning id`,
          [job.board_id, ids.get(c.id), job.user_id, c.comment, job.id],
        );
        // the sync servers show it to everyone who has the board open (apps/sync/src/comments.ts)
        await client.query(`select pg_notify('mirro_comments', $1)`, [JSON.stringify({ type: 'comment.created', boardId: job.board_id, commentId: rows[0].id })]);
      }
      await client.query('commit');
    } catch (e) {
      await client.query('rollback').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  private editFor(job: Job, checked: Exclude<ReturnType<typeof checkReply>, { kind: 'critique' }>, objects: BoardObject[]): Edit {
    if (checked.kind === 'cluster') {
      const wanted = new Set(checked.reply.groups.flatMap((g) => g.noteIds));
      return clusterEdit(checked.reply, objects.filter((o) => wanted.has(o.id)));
    }
    const spot = freeSpot(objects);
    if (checked.kind === 'diagram') return diagramEdit(checked.reply, String(job.input.prompt ?? 'Diagram'), spot);
    return summaryEdit(checked.reply, spot);
  }

  private async apply(job: Job, edit: Edit): Promise<{ status: string; ids: Record<string, string> }> {
    const res = await this.internal('POST', '/internal/ai/apply', {
      runId: job.id,
      boardId: job.board_id,
      userId: job.user_id,
      kind: job.kind,
      ...edit,
    });
    if (res.status === 403) throw new Permanent('You can no longer edit this board, so the AI result was not added.');
    if (!res.ok) throw new NotSaved(`apply failed with ${res.status}`);
    return (await res.json()) as { status: string; ids: Record<string, string> };
  }

  private async internal(method: string, path: string, body?: unknown) {
    try {
      return await fetch(this.o.syncUrl + path, {
        method,
        headers: { 'x-internal-secret': this.o.internalSecret, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new NotSaved(`the sync server did not answer: ${(err as Error).message}`);
    }
  }
}
