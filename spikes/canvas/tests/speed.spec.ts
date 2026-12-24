// Task 26 speed runs (not one of the task 02 checks). Skipped unless SPIKE_SPEED=1.
//   SPIKE_SPEED=1 npx playwright test speed            all variants, 3 rounds
//   SPIKE_VARIANTS=tldraw,fast SPIKE_ROUNDS=5 ...      choose variants and rounds
// One board with the same 2,000 objects as check 5. Every round opens each variant once, in turn, in
// a fresh browser context, so a busy moment on the machine hits all variants alike. Writes results/speed.json.
import { test, expect, Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';

const env = Object.fromEntries(
  readFileSync('../../.env', 'utf8').split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const API = process.env.API_URL!;
const SYNC = process.env.SYNC_URL!;
const WEB = `http://127.0.0.1:${env.WEB_PORT || 5499}`;

// query string of each variant; "list" variants start on the board-list stand-in and click "Open board"
const VARIANTS: Record<string, string> = {
  tldraw: 'shapes=tldraw', // tldraw's own note, geo and text shapes (the task 02 result)
  'tldraw-one': 'shapes=tldraw&chunk=0',
  fast: '', // light shapes + plain boxes when zoomed out, chunks of 200
  'fast-nofar': 'far=0', // light shapes, text kept when zoomed out
  'fast-one': 'chunk=0', // light shapes, all objects in one step
  list: 'list=1', // fast + canvas code loaded while on the board list
  'list-nopreload': 'list=1&preload=0',
};

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    spike: any;
  }
}

// share of time all CPU cores were busy during the last `ms` (other programs included)
async function cpuBusy(ms = 1000) {
  const snap = () => os.cpus().reduce((a, c) => ({ idle: a.idle + c.times.idle, total: a.total + Object.values(c.times).reduce((x, y) => x + y, 0) }), { idle: 0, total: 0 });
  const a = snap();
  await new Promise((r) => setTimeout(r, ms));
  const b = snap();
  return Math.round(100 * (1 - (b.idle - a.idle) / (b.total - a.total)));
}

type Run = { variant: string; round: number; cpuBusyBefore: number; firstView: number; all: number; longest: number; mounted: number; synced: number; fps1: number; fps025: number; fps01: number };

test('speed of 2,000 objects, variant by variant', async ({ browser, headless }) => {
  test.skip(!process.env.SPIKE_SPEED, 'set SPIKE_SPEED=1 to run the speed comparison');
  const rounds = Number(process.env.SPIKE_ROUNDS ?? 3);
  const names = (process.env.SPIKE_VARIANTS ?? Object.keys(VARIANTS).join(',')).split(',');
  test.setTimeout(120_000 + rounds * names.length * 60_000);

  const s = await (await fetch(`${API}/api/eval/session`, { method: 'POST' })).json();
  const url = (query: string) => `${WEB}/tldraw.html?board=${s.board_id}&token=${s.owner_token}&user=B&role=owner&${query}`;

  // seed once through a tab, so the objects are saved by the sync server like real edits
  const seedPage = await (await browser.newContext()).newPage();
  await seedPage.goto(url(''));
  await seedPage.waitForFunction(() => window.spike?.ready, null, { timeout: 60_000 });
  await seedPage.evaluate(async () => {
    window.spike.board.doc.transact(() => window.spike.board.writeFromLibrary(window.spike.makeObjects(2000, 'o'), []), 'seed');
    while (window.spike.libCount() < 2000) await new Promise((r) => setTimeout(r, 10));
  });
  await expect
    .poll(async () => (await (await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { headers: { authorization: `Bearer ${s.owner_token}` } })).json()).objects.length, { timeout: 30_000 })
    .toBe(2000);
  await seedPage.context().close();

  const runs: Run[] = [];
  for (let round = 1; round <= rounds; round++) {
    for (const variant of names) {
      const query = VARIANTS[variant];
      if (query === undefined) throw new Error(`unknown variant ${variant}`);
      const cpuBusyBefore = await cpuBusy();
      const ctx = await browser.newContext();
      const page: Page = await ctx.newPage();
      await page.goto(url(query));
      if (query.includes('list=1')) {
        // the user looks at the board list for 3 s, then opens the board
        await page.waitForSelector('#open-board');
        await page.waitForTimeout(3000);
        await page.click('#open-board');
      }
      await page.waitForFunction(() => window.spike?.ready && window.spike.libCount() === 2000, null, { timeout: 60_000, polling: 50 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const t = await page.evaluate(() => {
        const t = window.spike.timings;
        const rel = (k: string) => Math.round(t[k] - t.t0);
        return { firstView: rel('firstPaint'), all: rel('applied'), mounted: rel('mounted'), synced: rel('synced'), longest: Math.max(0, ...(window.spike.longTasks as number[])) };
      });
      const fps: number[] = [];
      for (const z of [1, 0.25, 0.1]) {
        await page.evaluate((z) => window.spike.setCamera(0, 0, z), z);
        await page.waitForTimeout(700);
        fps.push((await page.evaluate(() => window.spike.measurePan(3000))).avgFps);
      }
      runs.push({ variant, round, cpuBusyBefore, ...t, fps1: fps[0], fps025: fps[1], fps01: fps[2] });
      console.log(JSON.stringify(runs.at(-1)));
      await ctx.close();
    }
  }

  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const summary = Object.fromEntries(
    names.map((v) => {
      const r = runs.filter((x) => x.variant === v);
      const pick = (k: keyof Run) => ({ median: median(r.map((x) => x[k] as number)), all: r.map((x) => x[k]) });
      return [v, { firstView: pick('firstView'), all: pick('all'), longest: pick('longest'), fps1: pick('fps1'), fps025: pick('fps025'), fps01: pick('fps01') }];
    }),
  );
  mkdirSync('results', { recursive: true });
  writeFileSync(
    'results/speed.json',
    JSON.stringify(
      {
        when: new Date().toISOString(),
        machine: { cpu: os.cpus()[0].model, logicalCores: os.cpus().length, memoryGb: Math.round(os.totalmem() / 2 ** 30), os: `${os.type()} ${os.release()}` },
        browser: `Edge ${browser.version()}, ${headless ? 'headless' : 'visible window'}, 1280x800`,
        method:
          'Production build (vite preview) with the real API and sync server on this machine. One board with 2,000 objects (check 5 mix). Each round opens every variant once in a fresh browser context. firstView = ms from start (navigation, or the click on "Open board") until two frames after the first chunk is in tldraw; all = until every object is in tldraw; longest = longest main-thread task. Then the camera is moved every frame for 3 s at zoom 1, 0.25 and 0.1 and the average frame rate is recorded. cpuBusyBefore = share of all cores busy (other programs included) in the second before the run.',
        summary,
        runs,
      },
      null,
      2,
    ),
  );
});
