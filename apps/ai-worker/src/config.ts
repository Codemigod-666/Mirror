export const config = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://mirro:mirro@localhost:5432/mirro',
  // the sync server's own address inside the private network, never the public site
  syncUrl: process.env.SYNC_INTERNAL_URL ?? `http://127.0.0.1:${process.env.SYNC_PORT ?? 4000}`,
  internalSecret: process.env.INTERNAL_SECRET ?? '',
  port: Number(process.env.AI_WORKER_PORT ?? 4100),
  provider: process.env.AI_PROVIDER ?? 'mock',
  // how often an idle worker looks for new jobs
  pollMs: Number(process.env.AI_POLL_MS ?? 1000),
  // a running job belongs to its worker this long after the last sign of life; then another worker takes it
  leaseMs: Number(process.env.AI_LEASE_MS ?? 60_000),
  // one AI call may not take longer than this
  timeoutMs: Number(process.env.AI_TIMEOUT_MS ?? 45_000),
  // with a main and a backup provider, how long each may take before the next one is asked
  eachProviderMs: Number(process.env.AI_EACH_PROVIDER_MS ?? 20_000),
  maxAttempts: Number(process.env.AI_MAX_ATTEMPTS ?? 3),
  retryDelayMs: Number(process.env.AI_RETRY_DELAY_MS ?? 2000),
};
