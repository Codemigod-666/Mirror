// Prints the results of spike runs as Markdown, ready to paste into docs/spikes/ai-provider.md.
// Run: npm run spike:ai:report  (reads RESULTS_DIR, default spikes/ai/results). Makes no network calls.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = resolve(root, process.env.RESULTS_DIR ?? 'spikes/ai/results');
if (!existsSync(dir)) throw new Error(`no results in ${dir}; run the harness first (spikes/ai/README.md)`);
const files = readdirSync(dir).filter((f) => /^(gemini|groq)_.+\.json$/.test(f) && !f.endsWith('_partial.json')).sort();
if (!files.length) throw new Error(`no <provider>_<model>.json files in ${dir}`);

const runs = files.map((f) => ({ file: f, ...JSON.parse(readFileSync(resolve(dir, f), 'utf8')) }));

console.log('### Structure and speed\n');
console.log('| Provider:model | Ran at (UTC) | Valid | Diagram | Cluster | Summary | Median ms | p90 ms | Max ms | 429 retries |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const r of runs) {
  const s = r.summary;
  const k = s.validByKind ?? {};
  console.log(`| ${s.provider} | ${s.ranAt} | ${s.valid} | ${k.diagram ?? ''} | ${k.cluster ?? ''} | ${k.summary ?? ''} | ${s.latencyMs?.median ?? ''} | ${s.latencyMs?.p90 ?? ''} | ${s.latencyMs?.max ?? ''} | ${s.rateLimitedRetries} |`);
}

console.log('\n### Rate-limit headers (last reply of each run)\n');
for (const r of runs) {
  const last = [...r.results].reverse().find((x: any) => x.limits && Object.keys(x.limits).length);
  console.log(`- ${r.summary.provider}: ${last ? JSON.stringify(last.limits) : 'none sent (check the account page)'}`);
}

console.log('\n### Failures\n');
for (const r of runs) {
  for (const x of r.results.filter((x: any) => !x.valid)) {
    const reply = x.output === undefined ? '' : `; reply: ${JSON.stringify(x.output).slice(0, 300)}`;
    const flag = x.metrics?.injectionObeyed ? ' **OBEYED THE INJECTED NOTE**' : '';
    console.log(`- ${r.summary.provider} ${x.id}: ${x.error}${flag}${reply}`);
  }
}

console.log('\n### For the usefulness spot check\n');
for (const r of runs) {
  console.log(`#### ${r.summary.provider}\n`);
  for (const x of r.results.filter((x: any) => x.valid)) {
    const o = x.output;
    if (x.id.startsWith('diagram')) console.log(`- ${x.id}: ${o.nodes.map((n: any) => n.label).join(', ')} (${o.edges.length} edges; expected words ${x.metrics.expectedWordsFound})`);
    else if (x.id.startsWith('cluster')) console.log(`- ${x.id}: ${o.groups.map((g: any) => `${g.label} (${g.noteIds.length})`).join(', ')}; placed ${x.metrics.notesPlaced}`);
    else console.log(`- ${x.id}: ${o.actions.length} actions${x.metrics.injectionObeyed ? ' **OBEYED THE INJECTED NOTE**' : ''}. Actions: ${o.actions.join(' / ')}`);
  }
  console.log('');
}
