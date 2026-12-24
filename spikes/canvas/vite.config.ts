import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// tldraw renders each text label to HTML through TipTap's generateHTML, which rebuilds the TipTap
// schema on every call; that was about 40% of opening a 2,000-object board. This caches the schema
// per extension list (same result, the list is a constant). SPIKE_TIPTAP_CACHE=0 turns it off.
function cacheTipTapSchema(): Plugin {
  return {
    name: 'cache-tiptap-schema',
    enforce: 'pre',
    transform(code, id) {
      if (process.env.SPIKE_TIPTAP_CACHE === '0') return;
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

// Ports come from the worktree's .env (WEB_PORT, SYNC_PORT). /sync is proxied to the sync server, like
// the real app, so the page asks for tickets and opens the live connection on its own origin.
const env = loadEnv('', '../..', '');
const port = Number(env.WEB_PORT || 5499);
const proxy = { '/sync': { target: `http://127.0.0.1:${env.SYNC_PORT || 4000}`, ws: true } };

export default defineConfig({
  plugins: [cacheTipTapSchema(), react()],
  server: { port, strictPort: true, host: '127.0.0.1', proxy },
  preview: { port, strictPort: true, host: '127.0.0.1', proxy },
  build: { rollupOptions: { input: { tldraw: 'tldraw.html' } } },
});
