import { expect, test, type Page } from '@playwright/test';
import { drag, evalSession, hooks, openBoard, pageErrors, screenPoint } from './canvas-helpers';

test('cursors show the name of the other person, follow the mouse and go away', async ({ browser, request }) => {
  const s = await evalSession(request);
  const [a, v] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.viewer_token)]);
  const cursor = (p: Page) => p.locator('.tl-collaborator__cursor');
  await a.mouse.move(400, 300);
  await a.mouse.move(420, 320, { steps: 3 });
  await expect(cursor(v)).toHaveCount(1);
  await expect(cursor(v)).toContainText('Eval owner');
  const at = async () => Math.round((await cursor(v).boundingBox())!.x);
  const x = await at();
  await a.mouse.move(620, 320, { steps: 5 });
  await expect.poll(async () => (await at()) - x).toBeGreaterThan(150);
  await v.screenshot({ path: 'test-results/cursor.png' });
  // a viewer's cursor is visible too, and the own one is never drawn twice
  await v.mouse.move(500, 500, { steps: 3 });
  await expect(cursor(a)).toContainText('Eval viewer');
  await a.close();
  await expect(cursor(v)).toHaveCount(0);
  expect(pageErrors(v)).toEqual([]);
});

test('a connector stays attached when someone else moves its shape', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const from = await h.create({ type: 'rect', x: 200, y: 200, w: 140, h: 100, text: 'A' });
  const to = await h.create({ type: 'rect', x: 600, y: 200, w: 140, h: 100, text: 'B' });
  const [a, b] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.editor_token)]);
  const p1 = await screenPoint(a, from), p2 = await screenPoint(a, to);
  await a.keyboard.press('a');
  await drag(a, p1, p2.x - p1.x, 0);
  await expect.poll(async () => (await h.list()).filter((o) => o.type === 'connector').map((o) => [o.fromId, o.toId])).toEqual([[from, to]]);
  const end = (p: Page) => p.evaluate(() => {
    const { editor } = (window as any).__mirroCanvas;
    const b = editor.getShapePageBounds(editor.getCurrentPageShapes().find((x: any) => x.type === 'arrow'));
    return Math.round(b.maxY);
  });
  const before = await end(a);
  await b.keyboard.press('v');
  await drag(b, await screenPoint(b, to), 0, 250);
  await expect.poll(async () => (await end(a)) - before).toBeGreaterThan(120);
  await expect.poll(async () => (await end(b)) - before).toBeGreaterThan(120);
});

test('/b/<id>#token= opens a board as a test account, in this tab only', async ({ browser, request }) => {
  const s = await evalSession(request);
  const context = await browser.newContext();
  const [a, b] = [await context.newPage(), await context.newPage()];
  await a.goto(`/b/${s.board_id}#token=${s.editor_token}`);
  await b.goto(`/b/${s.board_id}#token=${s.viewer_token}`);
  await expect(a.getByTestId('board-role')).toHaveText('editor');
  await expect(b.getByTestId('board-role')).toHaveText('viewer');
  await expect(a.getByTestId('connection-status')).toHaveText('Live');
  expect(a.url()).not.toContain('token');
  expect(await a.evaluate(() => localStorage.getItem('mirro_token'))).toBeNull();
  // the token of a real account is not accepted from a link
  const r = await request.post('/api/auth/register', { data: { name: 'Real', email: `real-${Date.now()}@example.com`, password: 'long enough' } });
  const c = await (await browser.newContext()).newPage();
  await c.goto(`/b/${s.board_id}#token=${(await r.json()).token}`);
  await expect(c).toHaveURL(/\/login/);
});

test('six browsers edit at once and no edit is lost', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const pages = await Promise.all([s.owner_token, s.editor_token, s.owner_token, s.editor_token, s.owner_token, s.editor_token].map((t) => openBoard(browser, s, t)));
  await Promise.all(pages.map(async (p, n) => {
    for (let i = 0; i < 6; i++) {
      await p.keyboard.press('r');
      await drag(p, { x: 150 + n * 110, y: 180 + i * 75 }, 70, 45);
      await p.keyboard.press('Escape');
    }
  }));
  await expect.poll(async () => (await h.list()).length, { timeout: 20_000 }).toBe(36);
  for (const p of pages) await expect.poll(() => p.evaluate(() => (window as any).__mirroCanvas.editor.getCurrentPageShapes().length)).toBe(36);
  expect(pages.flatMap(pageErrors)).toEqual([]);
});
