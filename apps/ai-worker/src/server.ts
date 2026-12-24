import http from 'node:http';
import pg from 'pg';
import { config } from './config.js';
import { createProvider } from './provider.js';
import { Worker } from './worker.js';

// The ai-worker service: runs the job loop and answers a health check for Docker.
const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 4 });
// a lost idle connection (for example a database restart) must not stop the process
pool.on('error', (err) => console.error('ai-worker: idle database connection lost:', err.message));

if (!config.internalSecret) console.warn('ai-worker: INTERNAL_SECRET is not set, so the sync server will refuse every result');

const worker = new Worker({
  pool,
  provider: createProvider(config.provider),
  onStep: (job, step) => console.log(`ai-worker: job ${job.id} (${job.kind}, attempt ${job.attempts}): ${step}`),
});
worker.start();

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', provider: config.provider, busy: worker.busy }));
    return;
  }
  res.writeHead(404).end();
});
server.listen(config.port, '0.0.0.0', () => console.log(`ai-worker: health on :${config.port}, provider ${config.provider}`));

// On a normal stop the current job finishes first. If the process is killed instead, the job's lease runs out
// and the next worker runs it again; the sync server makes sure the result is applied only once.
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, async () => {
    server.close();
    await worker.stop();
    await pool.end();
    process.exit(0);
  });
}
