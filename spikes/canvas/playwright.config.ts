import { defineConfig } from '@playwright/test';
import { readFileSync } from 'node:fs';

// ports come from the worktree's .env, like the rest of the repo
const env = Object.fromEntries(
  readFileSync('../../.env', 'utf8').split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
process.env.API_URL ??= `http://127.0.0.1:${env.API_PORT ?? 3000}`;
process.env.SYNC_URL ??= `http://127.0.0.1:${env.SYNC_PORT ?? 4000}`;
process.env.DATABASE_URL ??= env.DATABASE_URL;

export default defineConfig({
  testDir: './tests',
  timeout: 180_000,
  workers: 1,
  reporter: 'list',
  // a visible window by default, so the speed numbers include real painting (SPIKE_HEADLESS=1 to hide it)
  use: { channel: 'msedge', viewport: { width: 1280, height: 800 }, headless: process.env.SPIKE_HEADLESS === '1' },
  webServer: [
    { command: 'npm run dev:api', cwd: '../..', url: `${process.env.API_URL}/api/health`, reuseExistingServer: true, timeout: 60_000 },
    { command: 'npm run dev:sync', cwd: '../..', url: `${process.env.SYNC_URL}/sync/health`, reuseExistingServer: true, timeout: 60_000 },
    // production build, so load times are not inflated by the dev server
    { command: 'npx vite build && npx vite preview', url: `http://127.0.0.1:${env.WEB_PORT || 5499}/tldraw.html`, reuseExistingServer: true, timeout: 180_000 },
  ],
});
