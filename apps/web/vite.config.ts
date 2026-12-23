import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the browser talks to one address; /api goes to the API and /sync to the sync server.
// Object routes belong to the sync server, the rest of /api to the API (same split as the production proxy).
const api = process.env.API_URL ?? 'http://127.0.0.1:3000';
const sync = process.env.SYNC_URL ?? 'http://127.0.0.1:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    host: '127.0.0.1',
    proxy: {
      '^/api/boards/[^/]+/objects': { target: sync, changeOrigin: true },
      '/sync': { target: sync, ws: true, changeOrigin: true },
      '/api': { target: api, changeOrigin: true },
    },
  },
});
