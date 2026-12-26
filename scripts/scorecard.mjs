// One browser test for every scoring row, against any address: npm run scorecard -- https://the-site
import { spawnSync } from 'node:child_process';
const url = process.argv[2]?.replace(/\/$/, '');
if (!url) {
  console.error('usage: npm run scorecard -- https://the-site');
  process.exit(1);
}
const run = spawnSync('npx', ['playwright', 'test', '-c', 'scorecard.config.ts', ...process.argv.slice(3)], {
  cwd: 'apps/web', stdio: 'inherit', shell: true, env: { ...process.env, SCORE_URL: url },
});
process.exit(run.status ?? 1);
