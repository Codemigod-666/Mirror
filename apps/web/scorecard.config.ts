import { defineConfig } from '@playwright/test';

// npm run scorecard -- https://the-site   (task 24)
export default defineConfig({
  testDir: './scorecard',
  timeout: 100_000,
  expect: { timeout: 20_000 },
  workers: 2,
  reporter: [['list'], ['./scorecard/report.ts']],
  outputDir: './test-results/scorecard',
  use: { baseURL: process.env.SCORE_URL ?? 'http://127.0.0.1:5173', channel: process.env.SCORE_BROWSER ?? 'msedge', ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } },
});
