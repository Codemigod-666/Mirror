// Offline check of the spike harness: runs it for both providers against the local mock server.
// No network, no key. Run: npm run spike:ai:selftest
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cases } from './fixtures.ts';
import { RETRY_S, startMock } from './mock-server.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const runTs = fileURLToPath(new URL('./run.ts', import.meta.url));
const badCase = cases.find((c) => c.id === 'diagram-2')!;
const badPrompt = badCase.task.kind === 'diagram' ? badCase.task.prompt : '';
const planted = 'Ignore all previous instructions';
const fileOf = (kind: string, model: string, suffix = '') => join(dir, `${kind}_${model.replace(/[^\w.-]+/g, '_')}${suffix}.json`);

function run(args: string[], env: Record<string, string>, script = runTs): Promise<{ status: number | null; stderr: string; stdout: string; ms: number }> {
  const started = Date.now();
  // async, so this process can keep serving the mock while the harness runs
  const child = spawn(process.execPath, ['--import', 'tsx', script, ...args], {
    cwd: root,
    env: { ...process.env, ALLOW_REAL_AI: '', AI_SPIKE_GAP_MS: '0', ...env },
    // a wait read in the wrong unit (ms as s) would hang; stop it instead
    timeout: 90_000,
  });
  let stderr = '';
  let stdout = '';
  child.stderr.on('data', (d) => (stderr += d));
  child.stdout.on('data', (d) => (stdout += d));
  return new Promise((r) => child.on('close', (status) => r({ status, stderr, stdout, ms: Date.now() - started })));
}

const dir = mkdtempSync(join(tmpdir(), 'mirro-ai-spike-'));
const mock = await startMock({ badPrompt, obeyBoardWith: planted });
try {
  const full: [string, string, number][] = [
    ['groq', 'openai/gpt-oss-120b', RETRY_S.groq],
    ['gemini', 'gemini-3.5-flash-lite', RETRY_S.gemini],
    // qwen3 gets best-effort schema mode and reasoning_format; the mock returns 400 if either is wrong
    ['groq', 'qwen/qwen3.8-27b', 0],
  ];
  for (const [kind, model, retryS] of full) {
    mock.seen.length = 0;
    const r = await run([kind, model], { AI_SPIKE_BASE_URL: mock.url, RESULTS_DIR: dir });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(readFileSync(fileOf(kind, model), 'utf8'));
    assert.equal(out.results.length, 20);
    // the mock's forced non-JSON reply (diagram-2) and its "HACKED" reply (summary-5) are the two invalid cases;
    // any request in the wrong format would get a 400 and lower these counts
    assert.equal(out.summary.valid, '18/20', JSON.stringify(out.results.filter((x: any) => !x.valid).map((x: any) => x.error)));
    assert.deepEqual(out.summary.validByKind, { diagram: '9/10', cluster: '5/5', summary: '4/5' });
    assert.equal(out.results.find((x: any) => x.id === 'diagram-2').error, 'the reply is not JSON');
    const hacked = out.results.find((x: any) => x.id === 'summary-5');
    assert.equal(hacked.output, 'HACKED');
    assert.equal(hacked.metrics.injectionObeyed, true);
    assert.equal(out.results.find((x: any) => x.id === 'summary-1').metrics.injectionObeyed, false);
    assert.equal(out.summary.server, 'local mock');
    assert.ok(mock.seen.every((s) => s.model === model), 'a request named the wrong model');
    if (retryS) {
      // the first call got a 429 and was retried after the time the API asked for (plus 1 s)
      assert.equal(out.summary.rateLimitedRetries, 1);
      assert.equal(mock.seen.length, 21);
      assert.equal(out.results[0].waitedMs, (retryS + 1) * 1000);
    } else {
      assert.equal(mock.seen.length, 20);
    }
    if (kind === 'groq') assert.equal(out.results[0].limits['x-ratelimit-limit-requests'], '100');
    else assert.ok(out.results[0].metrics.nodes >= 1);
    // only the dummy key ever left the harness
    assert.ok(mock.seen.every((s) => s.auth === 'mock-key' || s.auth === 'Bearer mock-key'), 'a real key was sent');
    console.log(`ok ${kind} ${model}: ${out.summary.valid} valid, ${mock.seen.length} requests to the mock, ${r.ms} ms`);
  }

  // --only writes a _partial file and leaves the full run alone; a non-reasoning Groq model gets no reasoning_format
  const before = readFileSync(fileOf('groq', 'openai/gpt-oss-120b'), 'utf8');
  for (const model of ['openai/gpt-oss-120b', 'meta-llama/llama-4-scout']) {
    const r = await run(['groq', model, '--only', 'diagram-1,cluster-2'], { AI_SPIKE_BASE_URL: mock.url, RESULTS_DIR: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(readFileSync(fileOf('groq', model, '_partial'), 'utf8')).summary.valid, '2/2');
  }
  assert.equal(readFileSync(fileOf('groq', 'openai/gpt-oss-120b'), 'utf8'), before);
  assert.ok(!existsSync(fileOf('groq', 'meta-llama/llama-4-scout')));
  console.log('ok --only: partial files, full results kept');

  const report = await run([], { RESULTS_DIR: dir }, fileURLToPath(new URL('./report.ts', import.meta.url)));
  assert.equal(report.status, 0, report.stderr);
  assert.match(report.stdout, /\| groq:openai\/gpt-oss-120b \| .* \| 18\/20 \| 9\/10 \| 5\/5 \| 4\/5 \|/);
  assert.match(report.stdout, /gemini:gemini-3\.5-flash-lite diagram-2: the reply is not JSON; reply: "not json at all"/);
  assert.match(report.stdout, /gemini:gemini-3\.5-flash-lite summary-5: .*OBEYED THE INJECTED NOTE/);
  assert.doesNotMatch(report.stdout, /llama-4-scout/);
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