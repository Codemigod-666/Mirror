export const config = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://mirro:mirro@localhost:5432/mirro',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret',
  port: Number(process.env.API_PORT ?? 3000),
  evalMode: process.env.EVAL_MODE === '1',
};
