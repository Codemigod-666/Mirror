import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({ connectionString: config.databaseUrl });
// a lost idle connection (for example a database restart) must not stop the process; the pool reconnects on the next query
pool.on('error', (err) => console.error('idle database connection lost:', err.message));

export const query = <T extends pg.QueryResultRow = any>(text: string, params?: unknown[]) =>
  pool.query<T>(text, params);
