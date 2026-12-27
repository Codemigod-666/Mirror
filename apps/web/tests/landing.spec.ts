import { test, expect } from '@playwright/test';

test('visitors see the front page with every feature; it leads to sign up and log in, also on a phone', async ({ browser }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const p = await (await browser.newContext({ viewport })).newPage();
    const problems: string[] = [];
    p.on('pageerror', (e) => problems.push(e.message));
    await p.goto('/');
    await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
    for (const theme of ['Draw', 'Work together', 'AI facilitator', 'Keep and share']) await expect(p.getByRole('region', { name: theme, exact: true })).toBeVisible();
    await p.getByRole('link', { name: 'See all features' }).click();
    await expect(p.getByRole('heading', { name: 'Export' })).toBeAttached();
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); // nothing sticks out sideways
    expect(await p.locator('main img').evaluateAll(async (all) => { for (const i of all as HTMLImageElement[]) { i.loading = 'eager'; await i.decode(); } return all.length; })).toBe(2);
    if (process.env.SHOTS) { await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: `out-canvas-${viewport.width}.png`, fullPage: true }); await p.screenshot({ path: `out-canvas-${viewport.width}-top.png` }); }
    await p.getByRole('link', { name: 'Log in' }).click();
    await expect(p).toHaveURL(/\/login$/);
    await p.goto('/');
    await p.getByRole('link', { name: 'Create your first board' }).first().click();
    await expect(p.getByRole('heading', { name: 'Create your account' })).toBeVisible();
    expect(problems).toEqual([]);
  }
});
