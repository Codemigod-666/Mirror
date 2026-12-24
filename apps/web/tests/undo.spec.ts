import { expect, test } from '@playwright/test';
import { evalSession, hooks, openBoard } from './canvas-helpers';

test('Ctrl+Z undoes, Ctrl+Y and Ctrl+Shift+Z redo, and undo leaves other people\'s objects alone', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const page = await openBoard(browser, s, s.owner_token);
  const count = async () => (await h.list()).length;
  await page.keyboard.press('r');
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(450, 340, { steps: 4 });
  await page.mouse.move(500, 380, { steps: 4 });
  await page.mouse.up();
  await expect.poll(count).toBe(1);
  const other = await h.create({ type: 'rect', x: 700, y: 300, w: 80, h: 60, text: '' });
  await expect(page.locator('.tl-shape')).toHaveCount(2);

  for (const redo of ['Control+y', 'Control+Shift+z']) {
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await h.list()).map((o) => o.id)).toEqual([other]);
    await page.keyboard.press('Control+z'); // nothing of mine left: the other object stays
    await page.keyboard.press(redo);
    await expect.poll(count, { message: redo }).toBe(2);
  }
});
