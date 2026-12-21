// Local Postgres without Docker. Data lives in ./.pgdata
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';

const dataDir = new URL('../.pgdata', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'mirro',
  password: 'mirro',
  port: 5432,
  persistent: true,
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
console.log('Postgres ready: postgres://mirro:mirro@localhost:5432/mirro (Ctrl+C to stop)');

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
