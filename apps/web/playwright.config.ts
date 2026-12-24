import { defineConfig } from '@playwright/test';

const WEB = 'http://127.0.0.1:5173';

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  workers: 1,
  use: { baseURL: WEB, channel: 'msedge' },
  webServer: [
    // reused when already running, so a developer's own servers are not restarted
    { command: 'npm run dev:api', cwd: '../..', url: 'http://127.0.0.1:3000/api/health', reuseExistingServer: true, timeout: 60_000 },
    { command: 'npm run dev', url: WEB, reuseExistingServer: true, timeout: 60_000 },
  ],
});
