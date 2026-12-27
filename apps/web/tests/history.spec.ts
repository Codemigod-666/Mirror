import { expect, test, type Page } from '@playwright/test';
import { canvasShapes, evalSession, hooks, openBoard, pageErrors, screenPoint } from './canvas-helpers';

const history = (p: Page) => p.getByTestId('history-panel');
const texts = async (h: ReturnType<typeof hooks>) => (await h.list()).map((o) => o.text).sort();
const draw = async (p: Page, x: number, y: number) => {
  await p.keyboard.press('r');
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x + 60, y + 40, { steps: 4 });
  await p.mouse.move(x + 120, y + 80, { steps: 4 });
  await p.mouse.up();
};

test('save a version, look at it, restore it live for everyone, and go forward again', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const keep = await h.create({ type: 'sticky', x: 200, y: 150, w: 180, h: 160, text: 'Plan A' });
  await h.create({ type: 'rect', x: 450, y: 150, w: 180, h: 120, text: 'Step 1' });
  const [owner, editor, commenter] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.editor_token), openBoard(browser, s, s.commenter_token)]);
  await expect(commenter.getByRole('button', { name: 'History' })).toHaveCount(0);

  await owner.getByRole('button', { name: 'History' }).click();
  await history(owner).getByRole('button', { name: 'Save version' }).click();
  await expect(history(owner)).toContainText('Version saved.');
  await expect(history(owner).getByTestId('version')).toHaveCount(1);
  await expect(history(owner).getByTestId('version')).toContainText('2 objects');
  await history(owner).getByRole('button', { name: 'Save version' }).click();
  await expect(history(owner)).toContainText('Nothing has changed');

  await h.patch(keep, { text: 'Plan B' });
  await h.create({ type: 'ellipse', x: 200, y: 400, w: 150, h: 120, text: 'New idea' });
  await expect.poll(() => texts(h)).toEqual(['New idea', 'Plan B', 'Step 1']);

  // looking changes nothing
  await history(owner).getByTestId('version').first().click();
  const preview = owner.getByTestId('version-preview');
  await expect(preview.locator('svg[role=img]')).toContainText('Plan A');
  await expect(preview.locator('svg[role=img]')).not.toContainText('New idea');
  await owner.screenshot({ path: 'test-results/version-preview.png' });
  await owner.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  expect(await texts(h)).toEqual(['New idea', 'Plan B', 'Step 1']);

  await history(owner).getByTestId('version').first().click();
  await owner.getByRole('button', { name: 'Restore this version' }).click();
  await owner.getByRole('button', { name: 'Yes, restore' }).click();
  await expect(history(owner)).toContainText('Restored the version from');
  await expect.poll(() => texts(h)).toEqual(['Plan A', 'Step 1']);
  // the other person sees it without a reload, and older history is still there
  await expect.poll(async () => Object.keys(await canvasShapes(editor)).length).toBe(2);
  await expect(editor.locator('.canvas')).toContainText('Plan A');
  await expect(history(owner).getByTestId('version')).toHaveCount(3);
  await expect(history(owner).getByTestId('version').first()).toContainText('after a restore');

  // the state before the restore is a version too
  await history(owner).getByTestId('version').nth(1).click();
  await expect(preview.locator('svg[role=img]')).toContainText('New idea');
  await owner.getByRole('button', { name: 'Restore this version' }).click();
  await owner.getByRole('button', { name: 'Yes, restore' }).click();
  await expect.poll(() => texts(h)).toEqual(['New idea', 'Plan B', 'Step 1']);
  expect([...pageErrors(owner), ...pageErrors(editor)]).toEqual([]);
});

const goOffline = async (p: Page) => {
  await p.route('**/sync/*/ticket', (r) => r.abort());
  await p.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(p.getByTestId('offline-notice')).toContainText('You can keep working');
};

test('two people edit offline and both keep their work, also when one closes the tab', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const shared = await h.create({ type: 'rect', x: 600, y: 350, w: 150, h: 100, text: 'Shared' });
  const [a, b] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.editor_token)]);
  await Promise.all([goOffline(a), goOffline(b)]);
  await draw(a, 200, 250);
  await draw(b, 400, 250);
  // both change the same object in different ways
  await a.evaluate((id) => (window as any).__mirroCanvas.editor.updateShape({ id: `shape:${id}`, type: 'mirro', x: 700 }), shared);
  await b.evaluate((id) => (window as any).__mirroCanvas.editor.updateShape({ id: `shape:${id}`, type: 'mirro', props: { text: 'From B' } }), shared);
  await a.waitForTimeout(800);
  expect((await h.list()).length).toBe(1);

  // B closes the tab while offline and comes back later in the same browser
  const context = b.context();
  await b.close();
  await a.unroute('**/sync/*/ticket');
  await expect(a.getByTestId('connection-status')).toHaveText('Live', { timeout: 15_000 });
  await expect.poll(async () => (await h.list()).length).toBe(2);
  const back = await context.newPage();
  await back.goto(`/b/${s.board_id}`);
  await expect(back.getByTestId('board-notice')).toContainText('Changes you made offline are now on the board', { timeout: 30_000 });
  await expect.poll(async () => (await h.list()).length).toBe(3);
  const o = (await h.list()).find((x) => x.id === shared)!;
  expect([Math.round(o.x), o.text]).toEqual([700, 'From B']);
  await expect.poll(async () => Object.keys(await canvasShapes(a)).length).toBe(3);

  // nothing is applied twice, and a normal reload shows no message
  await back.reload();
  await expect(back.getByTestId('connection-status')).toHaveText('Live', { timeout: 30_000 });
  await back.waitForTimeout(1000);
  await expect(back.getByTestId('board-notice')).toHaveCount(0);
  expect((await h.list()).length).toBe(3);
  expect(pageErrors(a)).toEqual([]);
});

test('offline edits of someone who may no longer edit are given up, with a message', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const id = await h.create({ type: 'rect', x: 600, y: 350, w: 150, h: 100, text: 'Keep' });
  const auth = { authorization: `Bearer ${s.owner_token}` };
  const members = (await (await request.get(`/api/boards/${s.board_id}/members`, { headers: auth })).json()).members as { userId: string; role: string }[];
  const p = await openBoard(browser, s, s.editor_token);
  await goOffline(p);
  await draw(p, 200, 250);
  const at = await screenPoint(p, id);
  await p.mouse.click(at.x, at.y);
  await p.keyboard.press('Delete');
  await p.waitForTimeout(500);
  const r = await request.patch(`/api/boards/${s.board_id}/members/${members.find((m) => m.role === 'editor')!.userId}`, { headers: auth, data: { role: 'viewer' } });
  expect(r.ok()).toBe(true);
  await p.unroute('**/sync/*/ticket');
  await expect(p.getByTestId('board-notice')).toContainText('You can no longer edit this board', { timeout: 30_000 });
  // the canvas shows the real board again
  await expect(p.locator('.canvas')).toContainText('Keep');
  await expect(p.locator('.tl-shape')).toHaveCount(1);
  expect(await texts(h)).toEqual(['Keep']);
});

test('the preview shows every note in the colour it has on the board', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const colors = ['black', 'grey', 'white', 'yellow', 'orange', 'red', 'light-red', 'green', 'light-green', 'blue', 'light-blue', 'violet', 'light-violet'];
  for (const [i, color] of colors.entries()) await h.create({ type: 'sticky', x: (i % 5) * 180, y: Math.floor(i / 5) * 180, w: 160, h: 160, text: color, color });
  const p = await openBoard(browser, s, s.owner_token);
  const board = await p.evaluate(() => {
    const { editor } = (window as any).__mirroCanvas;
    const theme = editor.getCurrentTheme().colors.light;
    return Object.fromEntries(editor.getCurrentPageShapes().map((x: any) => [x.props.color, theme[x.props.color].noteFill.toLowerCase()]));
  });
  expect(Object.keys(board).sort()).toEqual([...colors].sort());
  await p.getByRole('button', { name: 'History' }).click();
  await history(p).getByRole('button', { name: 'Save version' }).click();
  await history(p).getByTestId('version').first().click();
  await expect(p.getByTestId('version-preview').locator('svg[role=img]')).toContainText('light-violet');
  const shown = await p.getByTestId('version-preview').locator('svg[role=img] g').evaluateAll((all) => Object.fromEntries(all.map((g) => [g.textContent, g.querySelector('rect')!.getAttribute('fill')])));
  expect(shown).toEqual(board);
  await p.screenshot({ path: 'test-results/version-colours.png' });
  expect(pageErrors(p)).toEqual([]);
});
