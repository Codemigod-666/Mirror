import { test, expect } from '@playwright/test';

test('visitors can move and sort the features on the front page; it leads to sign up and log in, also on a phone', async ({ browser }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const p = await (await browser.newContext({ viewport })).newPage();
    const problems: string[] = [];
    p.on('pageerror', (e) => problems.push(e.message));
    await p.goto('/');
    await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
    const board = p.getByRole('region', { name: 'Features' });
    const note = board.getByRole('listitem').filter({ hasText: 'Live editing' });
    const shot = async (name: string) => { if (process.env.SHOTS) { await p.waitForTimeout(900); await p.screenshot({ path: `out-canvas-${viewport.width}-${name}.png`, fullPage: name === 'grouped' }); } };
    await expect(board.getByRole('listitem')).toHaveCount(23);
    await shot('messy');
    if (viewport.width > 1000) { // a mouse can move the notes
      await note.scrollIntoViewIfNeeded();
      const from = (await note.boundingBox())!;
      await p.mouse.move(from.x + 40, from.y + 40);
      await p.mouse.down();
      await p.mouse.move(from.x + 140, from.y + 100, { steps: 5 });
      await p.mouse.up();
      expect(Math.abs((await note.boundingBox())!.x - from.x)).toBeGreaterThan(60);
    }
    const inFrame = () => note.evaluate((li) => { const a = li.getBoundingClientRect(), b = li.closest('section')!.getBoundingClientRect(); return a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom; });
    const sort = board.getByRole('button', { name: 'Group by theme' });
    const pulses = () => sort.evaluate((b) => getComputedStyle(b).animationName);
    await p.mouse.move(5, 300);
    expect(await pulses()).toBe('land-ring');
    if (process.env.SHOTS) { await sort.scrollIntoViewIfNeeded(); await p.waitForTimeout(700); await board.locator('.land-top').screenshot({ path: `out-canvas-${viewport.width}-pulse.png` }); }
    await sort.click();
    await expect(board.getByRole('status')).toHaveText('23 notes sorted into 4 themes.');
    await expect.poll(inFrame).toBe(true);
    await shot('grouped');
    await board.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(inFrame).toBe(false);
    expect(await pulses()).toBe('none'); // it only asks once
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); // nothing sticks out sideways
    expect(await p.locator('main img').evaluateAll(async (all) => { for (const i of all as HTMLImageElement[]) { i.loading = 'eager'; await i.decode(); } return all.length; })).toBe(1);
    await p.getByRole('link', { name: 'Log in' }).click();
    await expect(p).toHaveURL(/\/login$/);
    await p.goto('/');
    await p.getByRole('link', { name: 'Create your first board' }).first().click();
    await expect(p.getByRole('heading', { name: 'Create your account' })).toBeVisible();
    expect(problems).toEqual([]);
  }
});
