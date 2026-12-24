export const config = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://mirro:mirro@localhost:5432/mirro',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret',
  port: Number(process.env.API_PORT ?? 3000),
  evalMode: process.env.EVAL_MODE === '1',
  // decision 10: AI runs per person per day, and for the whole site per day (UTC days)
  aiUserDailyLimit: Number(process.env.AI_USER_DAILY_LIMIT ?? 20),
  aiSiteDailyLimit: Number(process.env.AI_SITE_DAILY_LIMIT ?? 200),
};
