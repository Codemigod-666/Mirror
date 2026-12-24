// Offline check of the spike harness: runs it for both providers against the local mock server.
// No network, no key. Run: npm run spike:ai:selftest
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cases } from './fixtures.ts';
import { startMock } from './mock-server.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const runTs = fileURLToPath(new URL('./run.ts', import.meta.url));
const badCase = cases.find((c) => c.id === 'diagram-2')!;
const badPrompt = badCase.task.kind === 'diagram' ? badCase.task.prompt : '';

function run(args: string[], env: Record<string, string>, script = runTs): Promise<{ status: number | null; stderr: string; stdout: string }> {
  // async, so this process can keep serving the mock while the harness runs
  const child = spawn(process.execPath, ['--import', 'tsx', script, ...args], {
    cwd: root,
    env: { ...process.env, ALLOW_REAL_AI: '', AI_SPIKE_GAP_MS: '0', ...env },
  });
  let stderr = '';
  let stdout = '';
  child.stderr.on('data', (d) => (stderr += d));
  child.stdout.on('data', (d) => (stdout += d));
  return new Promise((r) => child.on('close', (status) => r({ status, stderr, stdout })));
}

const dir = mkdtempSync(join(tmpdir(), 'mirro-ai-spike-'));
const mock = await startMock({ badPrompt });
try {
  for (const [kind, model] of [['groq', 'openai/gpt-oss-120b'], ['gemini', 'gemini-3.5-flash-lite']]) {
    mock.seen.length = 0;
    const r = await run([kind, model], { AI_SPIKE_BASE_URL: mock.url, RESULTS_DIR: dir });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(readFileSync(join(dir, `${kind}_${model.replace(/[^\w.-]+/g, '_')}.json`), 'utf8'));
    assert.equal(out.results.length, 20);
    // the mock's forced non-JSON reply is the one invalid case
    assert.equal(out.summary.valid, '19/20');
    assert.deepEqual(out.summary.validByKind, { diagram: '9/10', cluster: '5/5', summary: '5/5' });
    assert.equal(out.results.find((x: any) => x.id === 'diagram-2').error, 'the reply is not JSON');
    // the first call got a 429 and was retried
    assert.equal(out.summary.rateLimitedRetries, 1);
    assert.equal(mock.seen.length, 21);
    assert.equal(out.summary.server, 'local mock');
    if (kind === 'groq') assert.equal(out.results[0].limits['x-ratelimit-limit-requests'], '100');
    else assert.ok(out.results[0].metrics.nodes >= 1);
    // only the dummy key ever left the harness
    assert.ok(mock.seen.every((s) => s.auth === 'mock-key' || s.auth === 'Bearer mock-key'), 'a real key was sent');
    console.log(`ok ${kind}: ${out.summary.valid} valid, ${mock.seen.length} requests to the mock`);
  }

  const report = await run([], { RESULTS_DIR: dir }, fileURLToPath(new URL('./report.ts', import.meta.url)));
  assert.equal(report.status, 0, report.stderr);
  assert.match(report.stdout, /\| groq:openai\/gpt-oss-120b \| .* \| 19\/20 \| 9\/10 \| 5\/5 \| 5\/5 \|/);
  assert.match(report.stdout, /gemini:gemini-3\.5-flash-lite diagram-2: the reply is not JSON/);
  console.log('ok report');

  // a non-local server without ALLOW_REAL_AI=1 is refused before any request is made
  mock.seen.length = 0;
  const refused = await run(['groq', 'openai/gpt-oss-120b'], { AI_SPIKE_BASE_URL: 'https://example.invalid', RESULTS_DIR: dir });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Real AI calls are switched off/);
  assert.equal(mock.seen.length, 0);
  console.log('ok guard: real providers refused without ALLOW_REAL_AI=1');
} finally {
  await mock.close();
  rmSync(dir, { recursive: true, force: true });
}
