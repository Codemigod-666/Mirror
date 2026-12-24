import Fastify from 'fastify';
import { config } from './config.js';
import { query } from './db.js';
import { authRoutes } from './auth.js';
import { workspaceRoutes } from './routes/workspaces.js';
import { boardRoutes } from './routes/boards.js';
import { memberRoutes } from './routes/members.js';
import { accessRoutes } from './routes/access.js';
import { evalRoutes } from './routes/eval.js';
import { commentRoutes } from './routes/comments.js';
import { aiRoutes } from './routes/ai.js';

export function buildServer() {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });

  app.get('/api/health', async () => {
    const { rows } = await query('select 1 as ok');
    return { status: 'ok', db: rows[0].ok === 1 };
  });

  app.register(authRoutes);
  app.register(workspaceRoutes);
  app.register(memberRoutes);
  app.register(boardRoutes);
  app.register(accessRoutes);
  app.register(commentRoutes);
  app.register(evalRoutes);
  app.register(aiRoutes);
  return app;
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('server.ts')) {
  await buildServer().listen({ port: config.port, host: '0.0.0.0' });
}
