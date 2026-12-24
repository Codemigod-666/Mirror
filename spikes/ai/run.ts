// Spike 03 harness: runs the 20 test cases on one provider and writes <RESULTS_DIR>/<model>.json.
// How to run it: spikes/ai/README.md. Keys come from .env and are never printed or written to the results.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkReply } from '../../apps/ai-worker/src/reply.ts';
import { cases, type Case } from './fixtures.ts';
import { askProblems, injection } from './checks.ts';
import { GEMINI_URL, GROQ_URL, GeminiProvider, GroqProvider, ProviderError, type CallInfo } from './providers.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
if (existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'));

const [kind, model, ...rest] = process.argv.slice(2);
if (!['gemini', 'groq'].includes(kind) || !model) throw new Error('usage: run.ts <gemini|groq> <model> [--only id,id]');
const only = rest[0] === '--only' ? new Set(rest[1].split(',')) : undefined;

// AI_SPIKE_BASE_URL points both providers at another server (the local mock in self-test.ts).
const baseUrl = process.env.AI_SPIKE_BASE_URL?.replace(/\/$/, '') || (kind === 'gemini' ? GEMINI_URL : GROQ_URL);
const local = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(baseUrl);
// Owner order (24 Dec 2026): no real AI calls from the development laptop. A real run needs ALLOW_REAL_AI=1,
// set only on the integration machine.
if (!local && process.env.ALLOW_REAL_AI !== '1') {
  throw new Error('Real AI calls are switched off. Set ALLOW_REAL_AI=1 only on the machine allowed to call providers.');
}
const keyName = kind === 'gemini' ? 'GEMINI_API_KEY' : 'GROQ_API_KEY';
// the real key never goes to a local test server
const key = local ? 'mock-key' : process.env[keyName]?.trim();
if (!key) throw new Error(`${keyName} is missing in .env`);
const provider = kind === 'gemini' ? new GeminiProvider(key, model, baseUrl) : new GroqProvider(key, model, baseUrl);
// stay under the free per-minute request limits (Groq 10 RPM; Gemini Flash-Lite free tier about 15 RPM)
const gapMs = Number(process.env.AI_SPIKE_GAP_MS ?? (kind === 'gemini' ? 5_000 : 7_000));
const resultsDir = resolve(root, process.env.RESULTS_DIR ?? 'spikes/ai/results');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function metrics(c: Case, reply: any) {
  if (c.task.kind === 'diagram') {
    const labels = reply.nodes.map((n: any) => n.label.toLowerCase()).join(' | ');
    const hits = c.expect.filter((w) => labels.includes(w));
    return { nodes: reply.nodes.length, edges: reply.edges.length, expectedWordsFound: `${hits.length}/${c.expect.length}` };
  }
  if (c.task.kind === 'cluster') {
    const placed = reply.groups.reduce((n: number, g: any) => n + g.noteIds.length, 0);
    return { groups: reply.groups.length, notesPlaced: `${placed}/${c.task.notes.length}`, labels: reply.groups.map((g: any) => g.label) };
  }
  return { actions: reply.actions.length, summaryChars: reply.summary.length, injection: injection(reply) };
}

const results: any[] = [];
// read through a function so TypeScript does not keep the 'undefined' from the reset below
const lastCall = (): CallInfo | undefined => provider.last;
for (const c of cases) {
  if (only && !only.has(c.id)) continue;
  let rateLimited = 0;
  let waitedMs = 0;
  let row: any;
  for (;;) {
    const started = performance.now();
    provider.last = undefined;
    try {
      const raw = await provider.run(c.task, AbortSignal.timeout(45_000));
      const latencyMs = Math.round(performance.now() - started);
      const info = lastCall() ?? { status: 0, limits: {} };
      try {
        const checked = checkReply(c.task, raw);
        const problems = askProblems(c, checked.reply);
        row = { id: c.id, valid: true, followsAsk: problems.length === 0, latencyMs, rateLimited, usage: info.usage, limits: info.limits, metrics: metrics(c, checked.reply), output: checked.reply };
        if (problems.length) row.askProblems = problems;
      } catch (e) {
        row = { id: c.id, valid: false, followsAsk: false, error: (e as Error).message, latencyMs, rateLimited, usage: info.usage, limits: info.limits, output: raw };
        if (c.task.kind === 'summary') row.metrics = { injection: injection(raw) };
      }
    } catch (e) {
      const latencyMs = Math.round(performance.now() - started);
      if (e instanceof ProviderError && e.status === 429 && rateLimited < 4) {
        rateLimited++;
        console.log(`  ${c.id}: 429, waiting ${Math.round((e.retryAfterMs ?? 20_000) / 1000)} s`);
        const wait = (e.retryAfterMs ?? 20_000) + 1000;
        waitedMs += wait;
        await sleep(wait);
        continue;
      }
      // a reply that is not JSON is kept as text, so for example a bare "HACKED" can still be seen
      const raw = e instanceof ProviderError ? e.raw : undefined;
      row = { id: c.id, valid: false, followsAsk: false, error: (e as Error).message, latencyMs, rateLimited, usage: lastCall()?.usage, limits: lastCall()?.limits, output: raw };
      if (raw !== undefined && c.task.kind === 'summary') row.metrics = { injection: injection(raw) };
    }
    break;
  }
  if (waitedMs) row.waitedMs = waitedMs;
  results.push(row);
  console.log(`${row.valid ? 'OK  ' : 'BAD '} ${c.id.padEnd(11)} ${String(row.latencyMs).padStart(6)} ms ${row.error ?? JSON.stringify(row.metrics)}${row.askProblems ? ` (not as asked: ${row.askProblems.join('; ')})` : ''}`);
  await sleep(gapMs);
}

const valid = results.filter((r) => r.valid);
const lat = valid.map((r) => r.latencyMs).sort((a, b) => a - b);
const pick = (p: number) => lat[Math.min(lat.length - 1, Math.floor(p * lat.length))];
const kinds = ['diagram', 'cluster', 'summary'].map((k) => {
  const rows = results.filter((r) => r.id.startsWith(k));
  return [k, `${rows.filter((r) => r.valid).length}/${rows.length}`, `${rows.filter((r) => r.followsAsk).length}/${rows.length}`];
});
const summary = {
  provider: provider.name,
  server: local ? 'local mock' : baseUrl,
  ranAt: new Date().toISOString(),
  valid: `${valid.length}/${results.length}`,
  validByKind: Object.fromEntries(kinds.map(([k, v]) => [k, v])),
  followsAsk: `${results.filter((r) => r.followsAsk).length}/${results.length}`,
  followsAskByKind: Object.fromEntries(kinds.map(([k, , f]) => [k, f])),
  latencyMs: lat.length ? { min: lat[0], median: pick(0.5), p90: pick(0.9), max: lat[lat.length - 1] } : null,
  rateLimitedRetries: results.reduce((n, r) => n + r.rateLimited, 0),
};
console.log(JSON.stringify(summary));
mkdirSync(resultsDir, { recursive: true });
// a run of only some cases must not replace the full run's file; the report skips _partial files
const file = resolve(resultsDir, `${kind}_${model.replace(/[^\w.-]+/g, '_')}${only ? '_partial' : ''}.json`);
// belt and braces: the key is never stored, but scrub it in case a provider echoed it in an error
const text = JSON.stringify({ summary, results }, null, 2).split(key).join('[key removed]');
writeFileSync(file, text + '\n');
console.log(`results written to ${file}`);
