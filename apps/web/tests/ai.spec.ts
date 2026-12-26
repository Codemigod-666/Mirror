import { expect, test, type Page } from '@playwright/test';
import { evalSession, hooks, openBoard, pageErrors } from './canvas-helpers';

// needs the ai-worker with AI_PROVIDER=mock (npm run dev:ai)
const panel = (p: Page) => p.getByTestId('ai-panel');
const job = (p: Page) => panel(p).getByTestId('ai-job').first();
const openPanel = (p: Page) => p.getByRole('button', { name: 'AI', exact: true }).click();

test('group notes, draw a diagram and summarise, live for everyone, and another editor undoes it', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  for (const [i, text] of ['Login is slow', 'Login fails on phone', 'Price too high', 'Price page unclear'].entries()) {
    await h.create({ type: 'sticky', x: 100 + i * 200, y: 200, w: 180, h: 160, text });
  }
  const before = await h.list();
  const [a, b, c] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.editor_token), openBoard(browser, s, s.commenter_token)]);
  await expect(c.getByRole('button', { name: 'AI', exact: true })).toHaveCount(0);
  await openPanel(a);
  await openPanel(b);

  await expect(panel(a).getByTestId('ai-notes')).toContainText('all 4 notes');
  await panel(a).getByRole('button', { name: 'Group by theme' }).click();
  await expect(job(a)).toHaveAttribute('data-status', 'done', { timeout: 20_000 });
  const frames = async () => (await h.list()).filter((o) => o.type === 'frame').map((o) => o.text).sort();
  expect(await frames()).toEqual(['Login', 'Price']);
  await expect(b.locator('.tl-shape[data-shape-type="frame"]')).toHaveCount(2);

  // the other editor undoes it in one step, and the notes are back where they were
  await job(b).getByRole('button', { name: 'Undo' }).click();
  await expect(job(a)).toHaveAttribute('data-status', 'undone');
  await expect.poll(async () => (await h.list()).map((o) => [o.id, o.x, o.y]).sort()).toEqual(before.map((o) => [o.id, o.x, o.y]).sort());

  await panel(a).getByLabel('Draw a diagram').fill('Browser -> API -> Database');
  await panel(a).getByRole('button', { name: 'Draw diagram' }).click();
  await expect(job(a)).toHaveAttribute('data-status', 'done', { timeout: 20_000 });
  await job(b).getByRole('button', { name: 'Show' }).click();
  await expect(b.locator('.canvas')).toContainText('Browser');
  expect((await h.list()).filter((o) => o.type === 'connector').length).toBe(2);
  await a.screenshot({ path: 'test-results/ai-panel.png' });
  // nobody touched the diagram, so undoing it leaves nothing behind (arrows included)
  await b.waitForTimeout(1000);
  await job(b).getByRole('button', { name: 'Undo' }).click();
  await expect(b.getByTestId('ai-note')).toHaveText('The AI result was undone.');
  await expect.poll(async () => (await h.list()).length).toBe(4);

  // the person who asked leaves at once; the result still arrives
  await panel(a).getByRole('button', { name: 'Summarise', exact: true }).click();
  await expect(panel(a).getByTestId('ai-job')).toHaveCount(3);
  await a.close();
  await expect.poll(async () => (await h.list()).some((o) => o.text === 'Board summary'), { timeout: 20_000 }).toBe(true);
  await expect(job(b)).toHaveAttribute('data-status', 'done');
  expect(pageErrors(b)).toEqual([]);
});

test('a failed run says why and leaves the board unchanged', async ({ browser, request }) => {
  const s = await evalSession(request);
  const p = await openBoard(browser, s, s.editor_token);
  await openPanel(p);
  await expect(panel(p).getByRole('button', { name: 'Group by theme' })).toBeDisabled();
  await panel(p).getByRole('button', { name: 'Summarise', exact: true }).click();
  await expect(job(p)).toContainText('no text to summarise', { timeout: 20_000 });
  await expect(panel(p).getByRole('button', { name: 'Summarise', exact: true })).toBeEnabled();
  expect(await hooks(request, s).list()).toEqual([]);
});
