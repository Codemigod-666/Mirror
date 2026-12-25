import { expect, test } from '@playwright/test';
import { evalSession, hooks, openBoard, screenPoint } from './canvas-helpers';

test('the text of existing objects can be edited, also after typing in the comment box', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const at = { sticky: [150, 150], rect: [400, 150], ellipse: [650, 150], text: [150, 400] } as const;
  const ids: Record<string, string> = {};
  for (const [type, [x, y]] of Object.entries(at)) ids[type] = await h.create({ type, x, y, w: 200, h: 120, text: 'Old' });
  const page = await openBoard(browser, s, s.owner_token);
  const text = async (type: string) => (await h.list()).find((o) => o.id === ids[type])?.text;

  for (const type of Object.keys(at)) {
    const p = await screenPoint(page, ids[type]);
    await page.mouse.dblclick(p.x, p.y);
    await page.keyboard.press('End'); // a double click also selects the word
    await page.keyboard.type(` ${type}`);
    await page.keyboard.press('Escape');
    await expect.poll(() => text(type), { message: type }).toBe(`Old ${type}`);
  }

  // the keys must go to the board again after the comment box was used
  await page.getByRole('button', { name: /^Comments/ }).click();
  await page.getByLabel('New comment').fill('draft');
  const p = await screenPoint(page, ids.rect, 0.5, 0.9); // beside the letters
  await page.mouse.dblclick(p.x, p.y);
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect.poll(() => text('rect')).toBe('Old rect!');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await h.list()).length).toBe(3);

  // text in the middle of the shape, also when it has more than one line
  await h.patch(ids.ellipse, { text: 'one\ntwo\nthree' });
  const label = page.locator('.mirro-ellipse .tl-text-content');
  await expect(label).toContainText('three');
  const [inner, outer] = [await label.boundingBox(), await page.locator('.mirro-ellipse').boundingBox()];
  expect(Math.abs(inner!.y + inner!.height / 2 - (outer!.y + outer!.height / 2))).toBeLessThan(4);
  await page.screenshot({ path: 'text-edit.png' });
});
