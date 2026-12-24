import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// same ports as the dev servers, read from the root .env so a second checkout does not reuse another one's servers
const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
const WEB = `http://127.0.0.1:${process.env.WEB_PORT ?? 5173}`;
const API = `http://127.0.0.1:${process.env.API_PORT ?? 3000}`;
const SYNC = `http://127.0.0.1:${process.env.SYNC_PORT ?? 4000}`;

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  // live sync and the canvas need a few seconds on a busy machine
  expect: { timeout: 15_000 },
  workers: 1,
  use: { baseURL: WEB, channel: 'msedge' },
  webServer: [
    // reused when already running, so a developer's own servers are not restarted
    { command: 'npm run dev:api', cwd: '../..', url: `${API}/api/health`, reuseExistingServer: true, timeout: 60_000 },
    { command: 'npm run dev:sync', cwd: '../..', url: `${SYNC}/sync/health`, reuseExistingServer: true, timeout: 60_000 },
    { command: 'npm run dev', url: WEB, reuseExistingServer: true, timeout: 60_000 },
  ],
});