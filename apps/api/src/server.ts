import Fastify from 'fastify';
import { config } from './config.js';
import { query } from './db.js';
import { authRoutes } from './auth.js';
import { workspaceRoutes } from './routes/workspaces.js';
import { boardRoutes } from './routes/boards.js';

export function buildServer() {
  const app = Fastify({ logger: true });

  app.get('/api/health', async () => {
    const { rows } = await query('select 1 as ok');
    return { status: 'ok', db: rows[0].ok === 1 };
  });

  // TODO (you): register auth, workspace, board and eval routes here. See docs/N1.md.
  app.register(authRoutes);
  app.register(workspaceRoutes);
  app.register(boardRoutes);
  return app;
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('server.ts')) {
  await buildServer().listen({ port: config.port, host: '0.0.0.0' });
}
