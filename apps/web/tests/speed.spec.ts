// Speed of the canvas with 2,000 objects (task 26). Not part of the normal test run.
// Measure a production build in a visible window:
//   1. npm run dev:api and npm run dev:sync (repo root)
//   2. in apps/web: $env:VITE_CANVAS_HOOK='1'; npx vite build; npx vite preview
//   3. in apps/web: $env:MIRRO_SPEED='1'; npx playwright test speed --headed
// MIRRO_SPEED_VARIANTS=tldraw,light,light-list and MIRRO_SPEED_ROUNDS=2 choose what runs;
// MIRRO_SPEED_SHOTS=1 saves a screenshot per variant and zoom in round 1.
// Results go to apps/web/test-results/speed.json and the console.
import { expect, test, type Browser } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { evalSession, hooks, type Session } from './canvas-helpers';

test.skip(process.env.MIRRO_SPEED !== '1', 'speed measurement: set MIRRO_SPEED=1');

// direct = the board URL is opened in a new tab; list = the user waits 3 s on the board list
// (which preloads the canvas code) and then clicks the board
const VARIANTS: Record<string, { open: 'direct' | 'list'; query: string }> = {
  tldraw: { open: 'direct', query: '?canvas=tldraw' },
  light: { open: 'direct', query: '' },
  'light-farhide': { open: 'direct', query: '?far=hide' },
  'light-far0': { open: 'direct', query: '?far=0' },
  'light-chunk200': { open: 'direct', query: '?chunk=200' },
  'light-list': { open: 'list', query: '' },
};

// mixed board like the canvas spike's check 5: 5% connectors, 2% frames, the rest stickies, rects, ellipses, text
function makeObjects(n: number) {
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 50) * 260;
    const y = Math.floor(i / 50) * 260;
    const id = `s${i}`;
    if (i % 20 === 19) {
      out.push({ id, type: 'connector', x, y, w: 100, h: 0, text: '', fromId: `s${i - 1}`, toId: `s${i - 2}` });
      continue;
    }
    const type = i % 50 === 0 ? 'frame' : (['sticky', 'sticky', 'rect', 'ellipse', 'text'] as const)[i % 5];
    out.push({ id, type, x, y, w: 200, h: type === 'text' ? 40 : 200, text: `item ${i}` });
  }
  return out;
}

// share of all cores busy (other programs included) during one second
async function cpuBusy() {
  const sample = () =>
    os.cpus().reduce(
      (a, c) => ({ idle: a.idle + c.times.idle, total: a.total + Object.values(c.times).reduce((x, y) => x + y, 0) }),
      { idle: 0, total: 0 },
    );
  const a = sample();
  await new Promise((r) => setTimeout(r, 1000));
  const b = sample();
  return Math.round(100 * (1 - (b.idle - a.idle) / (b.total - a.total)));
}

async function newPage(browser: Browser, token: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript((t) => localStorage.setItem('mirro_token', t), token);
  return { context, page: await context.newPage() };
}

test('canvas speed with 2,000 objects', async ({ browser, request }) => {
  const names = (process.env.MIRRO_SPEED_VARIANTS ?? 'tldraw,light,light-list').split(',');
  const rounds = Number(process.env.MIRRO_SPEED_ROUNDS ?? 2);
  test.setTimeout(180_000 + rounds * names.length * 90_000);

  const s: Session = await evalSession(request);
  const h = hooks(request, s);
  const info = await (await request.get(`/api/boards/${s.board_id}`, { headers: { authorization: `Bearer ${s.owner_token}` } })).json();
  const board = info.board as { title: string; workspace_id: string };

  // seed through one tab's live connection, in one change
  {
    const { context, page } = await newPage(browser, s.owner_token);
    await page.goto(`/b/${s.board_id}`);
    await page.waitForFunction(() => (window as any).__mirroCanvas, null, { timeout: 60_000 });
    await page.evaluate((objs) => (window as any).__mirroCanvas.board.writeFromLibrary(objs, []), makeObjects(2000));
    await expect.poll(async () => (await h.list()).length, { timeout: 60_000 }).toBe(2000);
    await context.close();
  }

  const runs: Record<string, number | string>[] = [];
  for (let round = 1; round <= rounds; round++) {
    for (const name of names) {
      const v = VARIANTS[name];
      if (!v) throw new Error(`unknown variant ${name}`);
      const cpuBusyBefore = await cpuBusy();
      const { context, page } = await newPage(browser, s.owner_token);
      let t0 = 0;
      if (v.open === 'list') {
        await page.goto(`/w/${board.workspace_id}${v.query}`);
        const link = page.getByRole('link', { name: board.title, exact: true }).first();
        await link.waitFor();
        await page.waitForTimeout(3000);
        await page.evaluate(() => addEventListener('click', () => ((window as any).__t0 = performance.now()), { capture: true, once: true }));
        await link.click();
        t0 = await page.evaluate(() => (window as any).__t0);
      } else {
        await page.goto(`/b/${s.board_id}${v.query}`);
      }
      await page.waitForFunction(() => performance.getEntriesByName('mirro:loaded').length > 0, null, { timeout: 90_000, polling: 50 });
      const marks = await page.evaluate((t0) => {
        const at = (n: string) => Math.round((performance.getEntriesByName(`mirro:${n}`)[0]?.startTime ?? NaN) - t0);
        const types = new Set((window as any).__mirroCanvas.editor.getCurrentPageShapes().map((x: { type: string }) => x.type));
        return { mounted: at('canvas-mounted'), synced: at('synced'), firstView: at('first-view'), all: at('loaded'), shapeTypes: [...types].sort().join('+') };
      }, t0);
      const fps: number[] = [];
      for (const z of [1, 0.25, 0.15, 0.1]) {
        fps.push(
          await page.evaluate(async (z) => {
            const { editor } = (window as any).__mirroCanvas;
            editor.setCamera({ x: 0, y: 0, z });
            await new Promise((r) => setTimeout(r, 700));
            return new Promise<number>((resolve) => {
              const deltas: number[] = [];
              let last = performance.now();
              const start = last;
              const tick = (now: number) => {
                deltas.push(now - last);
                last = now;
                const c = editor.getCamera();
                editor.setCamera({ x: c.x - 15, y: c.y - 6, z: c.z });
                if (now - start < 3000) requestAnimationFrame(tick);
                else {
                  const d = deltas.slice(1);
                  resolve(Math.round((d.length / d.reduce((a, b) => a + b, 0)) * 10000) / 10);
                }
              };
              requestAnimationFrame(tick);
            });
          }, z),
        );
        if (process.env.MIRRO_SPEED_SHOTS === '1' && round === 1) await page.screenshot({ path: `test-results/speed-${name}-z${z}.png` });
      }
      runs.push({ variant: name, round, cpuBusyBefore, ...marks, fps1: fps[0], fps025: fps[1], fps015: fps[2], fps01: fps[3] });
      console.log(JSON.stringify(runs.at(-1)));
      await context.close();
    }
  }

  mkdirSync('test-results', { recursive: true });
  writeFileSync(
    'test-results/speed.json',
    JSON.stringify(
      {
        when: new Date().toISOString(),
        machine: { cpu: os.cpus()[0]?.model, cores: os.cpus().length, memGB: Math.round(os.totalmem() / 2 ** 30), os: `${os.type()} ${os.release()}` },
        browser: `${browser.browserType().name()} ${browser.version()}`,
        method:
          'Production build (vite preview, VITE_CANVAS_HOOK=1) with the real API and sync server on this machine. One board with 2,000 objects. Each variant opens in a fresh browser context. Times are ms from navigation start (direct) or from the click on the board in the list (list) to the mirro:* performance marks of CanvasView; firstView = two frames after the first chunk is in tldraw, all = every object in tldraw. fps = average frame rate while the camera moves every frame for 3 s at zoom 1, 0.25 and 0.1. cpuBusyBefore = share of all cores busy (other programs included) in the second before the run.',
        runs,
      },
      null,
      2,
    ),
  );
});
