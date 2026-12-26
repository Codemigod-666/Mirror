import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// tldraw renders each text label to HTML through TipTap's generateHTML, which rebuilds the TipTap
// schema on every call; that was about 40% of opening a 2,000-object board (docs/spikes/canvas.md).
// This caches the schema per extension list (same result, the list is a constant). It fails the build
// loudly if a tldraw update changes the patched line. MIRRO_TIPTAP_CACHE=0 turns it off.
function cacheTipTapSchema(): Plugin {
  return {
    name: 'cache-tiptap-schema',
    enforce: 'pre',
    transform(code, id) {
      if (process.env.MIRRO_TIPTAP_CACHE === '0') return;
      if (!/tldraw[\\/]dist-esm[\\/]lib[\\/]utils[\\/]text[\\/]richText\.mjs$/.test(id)) return;
      if (!code.includes('generateHTML(richText, extensions2)')) throw new Error('tldraw richText.mjs changed: update cacheTipTapSchema');
      return (
        code.replace('generateHTML(richText, extensions2)', 'cachedGenerateHTML(richText, extensions2)') +
        `
import { getSchema as __getSchema, getHTMLFromFragment as __getHTMLFromFragment } from "@tiptap/core";
import { Node as __PmNode } from "@tiptap/pm/model";
const __schemas = new WeakMap();
function cachedGenerateHTML(doc, exts) {
  let schema = __schemas.get(exts);
  if (!schema) __schemas.set(exts, (schema = __getSchema(exts)));
  return __getHTMLFromFragment(__PmNode.fromJSON(schema, doc).content, schema);
}
`
      );
    },
  };
}

// The first page must not wait for tldraw (about 600 kB): one wrong import would pull it into the main file.
function keepTldrawLazy(): Plugin {
  return {
    name: 'keep-tldraw-lazy',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk' || !chunk.isEntry) continue;
        const first = new Set([chunk.fileName, ...chunk.imports]);
        for (const name of first) {
          const c = bundle[name];
          if (c?.type === 'chunk' && Object.keys(c.modules).some((m) => /node_modules[\\/]@?tldraw[\\/]/.test(m))) this.error(`tldraw is loaded by the first page (${name}); import it only from the canvas`);
        }
      }
    },
  };
}

// A board link needs the canvas code in any case, so its download starts with the page instead of after the
// first script has run. Other pages do not get it.
function preloadCanvasForBoards(): Plugin {
  return {
    name: 'preload-canvas',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        const canvas = Object.values(bundle ?? {}).find((c) => c.type === 'chunk' && c.name === 'CanvasView');
        if (!canvas) return html; // the dev server has no bundle
        const add = `if(/^\\/b\\//.test(location.pathname)){var l=document.createElement('link');l.rel='modulepreload';l.href='/${canvas.fileName}';document.head.append(l)}`;
        return html.replace('<script type="module"', () => `<script>${add}</script>\n    <script type="module"`);
      },
    },
  };
}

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
  const proxy = {
    '^/api/boards/[^/]+/(objects|versions|ai-runs)': { target: sync, changeOrigin: true },
    '/sync': { target: sync, ws: true, changeOrigin: true },
    '/api': { target: api, changeOrigin: true },
  };
  const port = Number(env.WEB_PORT ?? 5173);
  return {
    plugins: [cacheTipTapSchema(), keepTldrawLazy(), preloadCanvasForBoards(), react()],
    // the tldraw licence key is read from the root .env too (VITE_TLDRAW_LICENSE_KEY); it is not a secret
    envDir: fileURLToPath(new URL('../..', import.meta.url)),
    server: { port, strictPort: true, host: '127.0.0.1', proxy },
    // `vite preview` serves the production build with the same routes, for load-time measurements
    preview: { port, strictPort: true, host: '127.0.0.1', proxy },
  };
});
