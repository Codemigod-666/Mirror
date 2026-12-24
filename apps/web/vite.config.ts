import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Ports come from the root .env (API_PORT, SYNC_PORT, WEB_PORT), so several checkouts can run side by side.
// In development the browser talks to one address; /api goes to the API and /sync to the sync server.
// Object and version routes belong to the sync server, the rest of /api to the API (same split as the production proxy).
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, fileURLToPath(new URL('../..', import.meta.url)), ''), ...process.env };
  const api = env.API_URL ?? `http://127.0.0.1:${env.API_PORT ?? 3000}`;
  // WEB_SYNC=2 sends this dev server to the second sync server (`npm run dev:sync2`, task 22), so two browser
  // tabs on two web ports can show one board through two linked sync servers.
  const sync2Port = env.SYNC2_PORT ?? Number(env.SYNC_PORT ?? 4000) + 1;
  const sync = env.SYNC_URL ?? `http://127.0.0.1:${env.WEB_SYNC === '2' ? sync2Port : (env.SYNC_PORT ?? 4000)}`;
  return {
    plugins: [react()],
    server: {
      port: Number(env.WEB_PORT ?? 5173),
      strictPort: true,
      host: '127.0.0.1',
      proxy: {
        '^/api/boards/[^/]+/(objects|versions|ai-runs)': { target: sync, changeOrigin: true },
        '/sync': { target: sync, ws: true, changeOrigin: true },
        '/api': { target: api, changeOrigin: true },
      },
    },
  };
});