import type { AiProvider, AiTask } from './provider.js';
import { checkReply } from './reply.js';

// Asks the providers in order. The next one is used when a provider fails, is out of its free limit, takes
// too long, or gives a reply that could not go on the board. The worker's own time limit covers all of them.
// every provider refused because its limit is used up
export class OutOfLimit extends Error {}

export class BackupProvider implements AiProvider {
  readonly name: string;
  constructor(private providers: AiProvider[], private eachMs: number) {
    if (!providers.length) throw new Error('no AI provider is set');
    this.name = providers.map((p) => p.name).join(', then ');
  }

  async run(task: AiTask, signal: AbortSignal): Promise<unknown> {
    let last: unknown;
    let limited = 0;
    for (const p of this.providers) {
      const mine = AbortSignal.any([signal, AbortSignal.timeout(this.eachMs)]);
      try {
        const reply = await Promise.race([
          p.run(task, mine),
          new Promise<never>((_, reject) => mine.addEventListener('abort', () => reject(new Error('took too long')), { once: true })),
        ]);
        checkReply(task, reply);
        return reply;
      } catch (err) {
        last = err;
        if ((err as { status?: number }).status === 429) limited++;
        if (signal.aborted) break;
        // names the provider and the problem only; keys and board text are never in these messages
        console.error(`ai-worker: ${p.name} failed: ${(err as Error).message}`);
      }
    }
    throw limited === this.providers.length ? new OutOfLimit((last as Error).message) : last;
  }
}
