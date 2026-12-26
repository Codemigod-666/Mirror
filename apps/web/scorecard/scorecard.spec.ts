// Acts like the graders: only the test hooks, the test tokens in the link, and what a person sees.
// Needs EVAL_MODE=1 on the site. The AI row uses three real AI runs.
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';

type Session = Record<'board_id' | 'owner_token' | 'editor_token' | 'commenter_token' | 'viewer_token', string>;
type Obj = { id: string; type: string; x: number; y: number; w: number; h: number; text: string };

const start = async (request: APIRequestContext): Promise<Session> => {
  const r = await request.post('/api/eval/session');
  expect(r.status()).toBe(200);
  return r.json();
};
const hooks = (request: APIRequestContext, s: Session, token: string) => {
  const url = `/api/boards/${s.board_id}/objects`;
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  return {
    post: (data: object) => request.post(url, { headers, data }),
    patch: (id: string, data: object) => request.patch(`${url}/${id}`, { headers, data }),
    get: () => request.get(url, { headers }),
    list: async (): Promise<Obj[]> => (await (await request.get(url, { headers })).json()).objects,
    create: async (data: object): Promise<string> => {
      const r = await request.post(url, { headers, data });
      expect(r.status()).toBe(201);
      return (await r.json()).id;
    },
  };
};
const open = async (browser: Browser, s: Session, token: string) => {
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } })).newPage();
  await page.goto(`/b/${s.board_id}#token=${token}`);
  await expect(page.getByTestId('connection-status')).toHaveText('Live');
  return page;
};
const shapes = (p: Page) => p.locator('.canvas .tl-shape');
const shape = (p: Page, id: string) => p.locator(`.canvas .tl-shape[data-shape-id="shape:${id}"]`);
const middle = async (p: Page, id: string, fx = 0.5, fy = 0.5) => {
  const b = (await shape(p, id).boundingBox())!;
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
};
const drag = async (p: Page, from: { x: number; y: number }, dx: number, dy: number) => {
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  await p.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await p.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await p.mouse.up();
};
const draw = async (p: Page, key: string, x: number, y: number, w = 120, h = 80) => {
  await p.keyboard.press(key);
  await drag(p, { x, y }, w, h);
};

test('Permissions (10): every role, through the hooks and in the browser', async ({ browser, request }) => {
  const s = await start(request);
  const owner = hooks(request, s, s.owner_token);
  const id = await owner.create({ type: 'rect', x: 200, y: 200, w: 150, h: 100, text: 'Mine' });
  expect((await hooks(request, s, s.editor_token).patch(id, { x: 210 })).ok()).toBe(true);
  for (const token of [s.commenter_token, s.viewer_token]) {
    const h = hooks(request, s, token);
    expect((await h.get()).status()).toBe(200);
    expect((await h.post({ type: 'rect', x: 0, y: 0, w: 1, h: 1, text: '' })).status()).toBe(403);
    expect((await h.patch(id, { x: 0 })).status()).toBe(403);
  }
  expect((await hooks(request, s, '').get()).status()).toBe(401);
  const other = await start(request);
  expect([403, 404]).toContain((await hooks(request, s, other.owner_token).get()).status());
  const comment = (token: string) => request.post(`/api/boards/${s.board_id}/comments`, { headers: { authorization: `Bearer ${token}` }, data: { objectId: id, body: 'hello' } });
  expect((await comment(s.viewer_token)).status()).toBe(403);
  const share = (token: string) => request.get(`/api/boards/${s.board_id}/share`, { headers: { authorization: `Bearer ${token}` } });
  expect((await share(s.owner_token)).status()).toBe(200);
  expect((await share(s.editor_token)).status()).toBe(403);

  const viewer = await open(browser, s, s.viewer_token);
  await expect(shape(viewer, id)).toBeVisible();
  await draw(viewer, 'r', 500, 300);
  await drag(viewer, await middle(viewer, id), 100, 100);
  await viewer.waitForTimeout(500);
  const all = await owner.list();
  expect(all.map((o) => [o.id, o.x, o.y])).toEqual([[id, 210, 200]]);
  await expect(viewer.getByRole('button', { name: 'AI', exact: true })).toHaveCount(0);
});

test('Canvas (15): all six types, text, move, resize, delete, undo, redo, pan and zoom', async ({ browser, request }) => {
  const s = await start(request);
  const h = hooks(request, s, s.owner_token);
  const [a, b] = await Promise.all([open(browser, s, s.owner_token), open(browser, s, s.editor_token)]);
  await a.waitForTimeout(500);
  await draw(a, 'f', 60, 180, 200, 160);
  await draw(a, 'r', 320, 200);
  await draw(a, 'o', 500, 200);
  await a.keyboard.press('n');
  await a.mouse.click(420, 480);
  await a.waitForTimeout(400);
  await a.keyboard.type('Note');
  await a.keyboard.press('Escape');
  await a.keyboard.press('t');
  await a.mouse.click(700, 420);
  await a.waitForTimeout(400);
  await a.keyboard.type('Hello');
  await a.keyboard.press('Escape');
  await a.keyboard.press('a');
  await drag(a, { x: 380, y: 240 }, 180, 0);
  await expect.poll(async () => (await h.list()).map((o) => o.type).sort()).toEqual(['connector', 'ellipse', 'frame', 'rect', 'sticky', 'text']);
  const byType = Object.fromEntries((await h.list()).map((o) => [o.type, o])) as Record<string, Obj>;
  expect([byType.sticky!.text, byType.text!.text]).toEqual(['Note', 'Hello']);
  await expect(shapes(b)).toHaveCount(6);

  const get = async (id: string) => (await h.list()).find((o) => o.id === id);
  const rect = byType.ellipse!;
  await b.keyboard.press('v');
  await drag(b, await middle(b, rect.id, 0.5, 0.8), 0, 150);
  await expect.poll(async () => Math.round((await get(rect.id))!.y - rect.y)).toBe(150);
  await b.waitForTimeout(500);
  await drag(b, await middle(b, rect.id, 1, 1), 60, 40);
  await expect.poll(async () => Math.round((await get(rect.id))!.w - rect.w)).toBe(60);
  await b.keyboard.press('Delete');
  await expect(shape(a, rect.id)).toHaveCount(0);
  await b.keyboard.press('Control+z');
  await expect(shape(a, rect.id)).toHaveCount(1);
  await b.keyboard.press('Control+z');
  await expect.poll(async () => Math.round((await get(rect.id))!.w - rect.w)).toBe(0);
  await b.keyboard.press('Control+Shift+z');
  await expect.poll(async () => Math.round((await get(rect.id))!.w - rect.w)).toBe(60);
  expect(await h.list()).toHaveLength(6);

  const at = (await shape(b, byType.rect!.id).boundingBox())!;
  await b.mouse.move(600, 600);
  await b.mouse.wheel(100, 60);
  await expect.poll(async () => Math.round(at.x - (await shape(b, byType.rect!.id).boundingBox())!.x)).toBe(100);
  await b.keyboard.down('Control');
  await b.mouse.wheel(0, -200);
  await b.keyboard.up('Control');
  await expect.poll(async () => (await shape(b, byType.rect!.id).boundingBox())!.width).toBeGreaterThan(at.width * 1.05);
});

test('Realtime (20): many API users at once, then six browsers editing together', async ({ browser, request }) => {
  const s = await start(request);
  const owner = hooks(request, s, s.owner_token);
  const editor = hooks(request, s, s.editor_token);
  await Promise.all(Array.from({ length: 120 }, (_, i) => (i % 2 ? owner : editor).create({ type: 'rect', x: 700 + i * 20, y: 0, w: 10, h: 10, text: `api ${i}` })));
  const pages = await Promise.all(Array.from({ length: 6 }, (_, i) => open(browser, s, i % 2 ? s.editor_token : s.owner_token)));
  await pages[0]!.waitForTimeout(500);
  const during = Promise.all(Array.from({ length: 60 }, (_, i) => owner.create({ type: 'sticky', x: 700 + i * 20, y: 20, w: 10, h: 10, text: `more ${i}` })));
  await Promise.all(
    pages.map(async (p, i) => {
      for (let k = 0; k < 5; k++) await draw(p, 'r', 100 + k * 180, 175 + i * 90, 100, 50);
    }),
  );
  await during;
  await expect.poll(async () => (await owner.list()).length).toBe(120 + 60 + 30);
  for (const p of pages) await expect(shapes(p)).toHaveCount(210);
  const first = (await owner.list()).find((o) => o.y > 50)!;
  await editor.patch(first.id, { x: 640, y: 660 });
  const places = async (p: Page) => { const b = (await shape(p, first.id).boundingBox())!; return [Math.round(b.x), Math.round(b.y)].join(); };
  await expect.poll(async () => new Set(await Promise.all(pages.map(places))).size).toBe(1);
});

test('Offline and history (12): two people edit offline and merge; restore reaches everyone', async ({ browser, request }) => {
  const s = await start(request);
  const h = hooks(request, s, s.owner_token);
  const moved = await h.create({ type: 'rect', x: 200, y: 250, w: 150, h: 100, text: 'Shared' });
  const [a, b] = await Promise.all([open(browser, s, s.owner_token), open(browser, s, s.editor_token)]);
  await expect(shape(b, moved)).toBeVisible();
  await a.getByRole('button', { name: 'History' }).click();
  await a.getByTestId('history-panel').getByRole('button', { name: 'Save version' }).click();
  await expect(a.getByTestId('version')).toHaveCount(1);
  await Promise.all([a, b].map((p) => p.context().setOffline(true)));
  for (const p of [a, b]) await expect(p.getByTestId('offline-notice')).toBeVisible();
  await a.mouse.click(700, 700);
  await draw(a, 'r', 450, 250);
  await drag(b, await middle(b, moved), 0, 200);
  await draw(b, 'o', 650, 250);
  await b.waitForTimeout(500);
  expect(await h.list()).toHaveLength(1);
  await Promise.all([a, b].map((p) => p.context().setOffline(false)));
  await expect.poll(async () => (await h.list()).length, { timeout: 30_000 }).toBe(3);
  await expect.poll(async () => Math.round((await h.list()).find((o) => o.id === moved)!.y)).toBe(450);
  for (const p of [a, b]) await expect(shapes(p)).toHaveCount(3);

  await a.getByTestId('version').last().click();
  await a.getByRole('button', { name: 'Restore this version' }).click();
  await a.getByRole('button', { name: 'Yes, restore' }).click();
  for (const p of [a, b]) await expect(shapes(p)).toHaveCount(1);
  expect((await h.list()).map((o) => Math.round(o.y))).toEqual([250]);
});

test('Comments (5): a mention notifies live, opens the comment, and gets a reply', async ({ browser, request }) => {
  const s = await start(request);
  const id = await hooks(request, s, s.owner_token).create({ type: 'rect', x: 250, y: 200, w: 200, h: 120, text: 'Launch plan' });
  const [owner, other] = await Promise.all([open(browser, s, s.owner_token), open(browser, s, s.commenter_token)]);
  await owner.getByRole('button', { name: /^Comments/ }).click();
  await owner.waitForTimeout(300);
  const at = await middle(owner, id);
  await owner.mouse.click(at.x, at.y);
  const box = owner.getByLabel('New comment');
  await box.pressSequentially('Please check @eval com');
  await owner.getByRole('option', { name: /commenter/i }).click();
  await box.press('Enter');
  await expect(other.getByTestId('unread-count')).toHaveText('1');
  await other.getByRole('button', { name: /^Notifications, 1 unread/ }).click();
  await other.getByTestId('notification').click();
  const panel = other.getByTestId('comments-panel');
  await expect(panel).toContainText('Launch plan');
  await panel.getByRole('button', { name: 'Reply' }).click();
  await other.getByLabel(/^Reply to/).fill('Looks good');
  await other.getByLabel(/^Reply to/).press('Enter');
  await expect(owner.getByTestId('comments-panel').locator('.replies')).toContainText('Looks good');
});

test('AI (20): themes, diagram and summary, live for everyone, undone by a second editor', async ({ browser, request }) => {
  const s = await start(request);
  const h = hooks(request, s, s.owner_token);
  for (const [i, text] of ['Login is slow', 'Login fails on phone', 'Price too high', 'Price page unclear'].entries()) await h.create({ type: 'sticky', x: 60 + i * 190, y: 200, w: 170, h: 150, text });
  const before = JSON.stringify((await h.list()).map((o) => [o.id, o.x, o.y, o.text]).sort());
  const [a, b] = await Promise.all([open(browser, s, s.owner_token), open(browser, s, s.editor_token)]);
  for (const p of [a, b]) await p.getByRole('button', { name: 'AI', exact: true }).click();
  const panel = (p: Page) => p.getByTestId('ai-panel');
  const job = (p: Page) => panel(p).getByTestId('ai-job').first();
  const added = async (type: string) => (await h.list()).filter((o) => o.type === type).length;
  const undoneByB = async () => {
    await job(b).getByRole('button', { name: 'Undo' }).click();
    await expect(job(a)).toHaveAttribute('data-status', 'undone');
    await expect.poll(async () => JSON.stringify((await h.list()).map((o) => [o.id, o.x, o.y, o.text]).sort())).toBe(before);
  };
  const steps: [string, () => Promise<unknown>, string, number][] = [
    ['Group by theme', async () => {}, 'frame', 2],
    ['Draw diagram', () => panel(a).getByLabel('Draw a diagram').fill('draw the architecture of a URL shortener'), 'connector', 2],
    ['Summarise', async () => {}, 'text', 1],
  ];
  for (const [button, prepare, type, atLeast] of steps) {
    await prepare();
    await panel(a).getByRole('button', { name: button, exact: true }).click();
    await expect(job(a)).toHaveAttribute('data-status', 'done', { timeout: 45_000 });
    await expect(job(b)).toHaveAttribute('data-status', 'done');
    if (button === 'Summarise') expect((await h.list()).length).toBeGreaterThan(4);
    else expect(await added(type)).toBeGreaterThanOrEqual(atLeast);
    await undoneByB();
  }
});

test('Speed (8): 2,000 objects open in under 2 seconds with an empty cache, and panning is smooth', async ({ browser, request }) => {
  const s = await start(request);
  const h = hooks(request, s, s.owner_token);
  const all = Array.from({ length: 2000 }, (_, i) => ({ type: (['sticky', 'sticky', 'rect', 'ellipse', 'text'] as const)[i % 5], x: (i % 50) * 260, y: Math.floor(i / 50) * 260, w: 200, h: i % 5 === 4 ? 40 : 200, text: `item ${i}` }));
  let next = 0;
  await Promise.all(Array.from({ length: 30 }, async () => { while (next < all.length) await h.create(all[next++]!); }));
  const times: { shown: number; loaded: number }[] = [];
  let page!: Page;
  for (let i = 0; i < 3; i++) {
    page = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } })).newPage();
    await page.goto(`/b/${s.board_id}#token=${s.owner_token}`);
    await page.waitForFunction(() => performance.getEntriesByName('mirro:loaded').length);
    times.push(await page.evaluate(() => {
      const t = (n: string) => Math.round(performance.getEntriesByName(n)[0]!.startTime);
      return { shown: t('mirro:first-view'), loaded: t('mirro:loaded') };
    }));
    if (i < 2) await page.context().close();
  }
  await page.waitForTimeout(1500);
  await page.mouse.move(600, 400);
  const fps = page.evaluate(() => new Promise<number>((done) => {
    let frames = 0;
    const began = performance.now();
    const tick = (now: number) => { frames++; if (now - began < 2500) requestAnimationFrame(tick); else done(Math.round((frames * 1000) / (now - began))); };
    requestAnimationFrame(tick);
  }));
  for (let i = 0; i < 80; i++) { await page.mouse.wheel(25, 18); await page.waitForTimeout(16); }
  const middleOf = (k: 'shown' | 'loaded') => times.map((t) => t[k]).sort((x, y) => x - y)[1]!;
  test.info().annotations.push({ type: 'measured', description: `Visible after ${middleOf('shown')} ms, complete after ${middleOf('loaded')} ms (middle of 3 first visits). Panning at ${await fps} frames per second.` });
  expect(middleOf('loaded')).toBeLessThan(2000);
  expect(await fps).toBeGreaterThan(30);
});
