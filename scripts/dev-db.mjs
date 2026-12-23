// Local Postgres without Docker. Data lives in ./.pgdata
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dataDir = fileURLToPath(new URL('../.pgdata', import.meta.url));
const port = Number(process.env.PG_PORT ?? 5432);
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'mirro',
  password: 'mirro',
  port,
  persistent: true,
  // Match Docker's UTF-8, and do not depend on the en_US locale being installed.
  initdbFlags: ['--encoding=UTF8', '--locale=C', '--lc-messages=C'],
});

if (!existsSync(dataDir + '/PG_VERSION')) {
  await pg.initialise();
}
await pg.start();
try {
  await pg.createDatabase('mirro');
} catch {
  // already exists
}
console.log(`Postgres ready: postgres://mirro:mirro@localhost:${port}/mirro (Ctrl+C to stop)`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
