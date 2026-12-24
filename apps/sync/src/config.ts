import pg from 'pg';

export const config = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://mirro:mirro@localhost:5432/mirro',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret',
  port: Number(process.env.SYNC_PORT ?? 4000),
  // how often an open connection re-checks its role in the database
  revalidateMs: Number(process.env.SYNC_REVALIDATE_MS ?? 3000),
  // how often the live-comment listener checks that its database connection is still alive
  listenerPingMs: 15_000,
  // shared with the ai-worker; the /internal routes are off when it is empty
  internalSecret: process.env.INTERNAL_SECRET ?? '',
  // how long a live-connection ticket can be used (once)
  ticketTtlMs: 30_000,
};

export const pool = new pg.Pool({ connectionString: config.databaseUrl });
// a lost idle connection (for example a database restart) must not stop the process; the pool reconnects on the next query
pool.on('error', (err) => console.error('idle database connection lost:', err.message));

export const rank = { viewer: 1, commenter: 2, editor: 3, owner: 4 } as const;
export type Role = keyof typeof rank;

// same rule as apps/api/src/rbac.ts: board role wins, else workspace role
export async function getBoardRole(userId: string, boardId: string): Promise<Role | null> {
  const { rows } = await pool.query(
    `select coalesce(bm.role, wm.role) as role
       from boards b
       left join board_members bm on bm.board_id = b.id and bm.user_id = $1
       left join workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = $1
      where b.id = $2`,
    [userId, boardId],
  );
  return rows[0]?.role ?? null;
}
