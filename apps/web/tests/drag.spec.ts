import { expect, test } from '@playwright/test';
import { evalSession, hooks, openBoard, pageErrors } from './canvas-helpers';

test('a shape can be moved from its empty inside, by the person who drew it and by others', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const [a, b] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.editor_token)]);
  for (const key of ['r', 'o']) {
    await a.keyboard.press(key);
    await a.mouse.move(400, 300);
    await a.mouse.down();
    await a.mouse.move(480, 350, { steps: 4 });
    await a.mouse.move(560, 420, { steps: 4 });
    await a.mouse.up();
    await a.keyboard.press('Escape');
    await expect.poll(async () => (await h.list()).length).toBe(1);
    const x = async () => Math.round((await h.list())[0]!.x);
    let before = await x();
    for (const [p, px] of [[a, 440], [b, 500]] as const) {
      await p.waitForTimeout(500);
      // not on the edge and not on the middle, where the text is
      await p.mouse.move(px, 335);
      await p.mouse.down();
      await p.mouse.move(px + 30, 335, { steps: 4 });
      await p.mouse.move(px + 60, 335, { steps: 4 });
      await p.mouse.up();
      await p.keyboard.press('Escape');
      await expect.poll(async () => (await x()) - before).toBeGreaterThan(40);
      before = await x();
    }
    await a.keyboard.press('Control+a');
    await a.keyboard.press('Delete');
    await expect.poll(async () => (await h.list()).length).toBe(0);
  }
  expect([...pageErrors(a), ...pageErrors(b)]).toEqual([]);
});
