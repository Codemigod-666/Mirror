// Bugs found by using the board like a team would.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { canvasShapes, drag, evalSession, hooks, openBoard, pageErrors, screenPoint, type Session } from './canvas-helpers';

const both = (browser: Browser, s: Session) => Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.editor_token)]);
const boxOf = async (p: Page, id: string) => (await canvasShapes(p))[id]!;
async function typeInto(p: Page, id: string, text: string) {
  const c = await screenPoint(p, id);
  await p.mouse.dblclick(c.x, c.y);
  await p.waitForTimeout(400); // nobody types within the same instant
  await p.keyboard.type(text);
}
// whether the letters lie inside the shape
const fits = (p: Page, id: string) =>
  p.evaluate((id) => {
    const el = document.querySelector(`[data-shape-id="shape:${id}"]`)!;
    const s = el.getBoundingClientRect();
    const t = el.querySelector('.tl-text-content')!.getBoundingClientRect();
    return t.top >= s.top - 2 && t.bottom <= s.bottom + 2 && t.left >= s.left - 2 && t.right <= s.right + 2;
  }, id);

test('a loaded note and text grow with their text and size, for everyone', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const note = await h.create({ type: 'sticky', x: 150, y: 150, w: 150, h: 100, text: '' });
  const text = await h.create({ type: 'text', x: 500, y: 150, w: 170, h: 33, text: 'A heading here' });
  const [a, b] = await both(browser, s);
  await typeInto(a, note, 'This is a much longer idea that needs more room than the note had at first');
  await a.keyboard.press('Escape');
  await expect.poll(async () => (await boxOf(b, note)).h).toBeGreaterThan(130);
  const p = await screenPoint(a, text);
  await a.mouse.click(p.x, p.y);
  await a.getByTestId('style.size.xl').click();
  for (const page of [a, b]) for (const id of [note, text]) await expect.poll(() => fits(page, id), { message: id === note ? 'note' : 'text' }).toBe(true);
  expect(await boxOf(b, note)).toEqual(await boxOf(a, note));
  await b.screenshot({ path: 'test-results/grow-b.png' });
  expect([...pageErrors(a), ...pageErrors(b)]).toEqual([]);
});

test('a box with a long label keeps its height when others touch it', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const [a, b] = await both(browser, s);
  await a.keyboard.press('r');
  await drag(a, { x: 300, y: 250 }, 120, 60);
  await expect.poll(async () => (await h.list()).length).toBe(1);
  const id = (await h.list())[0]!.id;
  await typeInto(a, id, 'a label that is long enough to make this small box grow a lot');
  await a.keyboard.press('Escape');
  await expect.poll(async () => (await h.list())[0]!.h).toBeGreaterThan(100);
  await a.waitForTimeout(300);
  const height = Math.round((await h.list())[0]!.h);
  const c = await screenPoint(b, id);
  await b.mouse.click(c.x, c.y);
  for (let i = 0; i < 2; i++) {
    for (const p of [b, a]) {
      const x = (await h.list())[0]!.x;
      await p.keyboard.press('ArrowRight');
      await expect.poll(async () => (await h.list())[0]!.x).not.toBe(x);
      expect(Math.round((await h.list())[0]!.h)).toBe(height);
    }
  }
  expect(Math.round((await boxOf(a, id)).h)).toBe(height);
  expect(Math.round((await boxOf(b, id)).h)).toBe(height);
});

test('text enlarged by its corner is as big for everyone', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const [a, b] = await both(browser, s);
  await a.keyboard.press('t');
  await a.mouse.click(300, 300);
  await a.waitForTimeout(400);
  await a.keyboard.type('Big title');
  await a.keyboard.press('Escape');
  await expect.poll(async () => (await h.list())[0]?.text).toBe('Big title');
  const id = (await h.list())[0]!.id;
  const enlarge = async (p: Page, dx: number, dy: number) => drag(p, await screenPoint(p, id, 1, 1), dx, dy);
  const letters = (p: Page) => p.evaluate((id) => Math.round(document.querySelector(`[data-shape-id="shape:${id}"] .tl-text-content`)!.getBoundingClientRect().height), id);
  const small = await letters(b);
  await enlarge(a, 200, 80);
  await expect.poll(() => letters(b)).toBeGreaterThan(small * 1.8);
  expect(Math.abs((await letters(a)) - (await letters(b)))).toBeLessThan(6);
  // and the other way round
  const c = await screenPoint(b, id);
  await b.mouse.click(c.x, c.y);
  await b.waitForTimeout(500);
  const before = await letters(a);
  await enlarge(b, 200, 80);
  await expect.poll(() => letters(a)).toBeGreaterThan(before * 1.2);
  await expect.poll(async () => Math.abs((await letters(a)) - (await letters(b)))).toBeLessThan(6);
  expect(await fits(b, id)).toBe(true);
});

test('one person types in a note at a time, and the other sees who', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const note = await h.create({ type: 'sticky', x: 300, y: 250, w: 200, h: 200, text: 'base' });
  const [a, b] = await both(browser, s);
  await typeInto(a, note, ' one');
  await expect(b.getByTestId('typing-label')).toContainText('is typing');
  await typeInto(b, note, 'zzz');
  await a.keyboard.type(' more');
  await expect.poll(async () => (await h.list())[0]!.text).toBe('base one more');
  expect(await h.list()).toHaveLength(1);
  await b.screenshot({ path: 'test-results/typing-b.png' });
  await a.keyboard.press('Escape');
  await expect(b.getByTestId('typing-label')).toHaveCount(0);
  await b.keyboard.press('Escape');
  await typeInto(b, note, ' two');
  await expect.poll(async () => (await h.list())[0]!.text).toBe('base one more two');
  expect([...pageErrors(a), ...pageErrors(b)]).toEqual([]);
});

test('moving a frame takes its notes along, and one undo brings all back', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const frame = await h.create({ type: 'frame', x: 150, y: 150, w: 300, h: 250, text: 'Theme' });
  const inside = await h.create({ type: 'sticky', x: 200, y: 200, w: 120, h: 120, text: 'in' });
  const passed = await h.create({ type: 'sticky', x: 520, y: 220, w: 60, h: 60, text: 'out' });
  const [a, b] = await both(browser, s);
  const at = async (id: string) => { const o = (await h.list()).find((x) => x.id === id)!; return [Math.round(o.x), Math.round(o.y)]; };
  const start = await Promise.all([frame, inside, passed].map(at));
  const head = await screenPoint(a, frame, 0.05, 0);
  await a.mouse.move(head.x, head.y - 12);
  await a.mouse.down();
  await a.mouse.move(head.x + 150, head.y + 20, { steps: 6 });
  await a.waitForTimeout(900); // a pause in the middle is still one step
  await a.mouse.move(head.x + 300, head.y + 40, { steps: 6 });
  await a.mouse.up();
  await expect.poll(async () => (await at(frame))[0]).toBeGreaterThan(start[0]![0]! + 250);
  await a.waitForTimeout(300);
  const f = await at(frame);
  expect(await at(inside)).toEqual([start[1]![0]! + f[0]! - start[0]![0]!, start[1]![1]! + f[1]! - start[0]![1]!]);
  expect(await at(passed)).toEqual(start[2]);
  await expect.poll(async () => Math.round((await boxOf(b, inside)).x)).toBe((await at(inside))[0]);
  await a.keyboard.press('Control+z');
  await expect.poll(() => Promise.all([frame, inside, passed].map(at))).toEqual(start);
});

test('undo takes back one whole gesture, and quick deletes one by one', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const a = await openBoard(browser, s, s.owner_token);
  const count = async () => (await h.list()).length;
  await a.keyboard.press('r');
  await a.mouse.move(300, 300);
  await a.mouse.down();
  await a.mouse.move(360, 340, { steps: 4 });
  await a.waitForTimeout(1000);
  await a.mouse.move(500, 430, { steps: 4 });
  await a.waitForTimeout(1000);
  await a.mouse.up();
  await expect.poll(async () => Math.round((await h.list())[0]?.w ?? 0)).toBe(200);
  await a.keyboard.press('Control+z');
  await expect.poll(count).toBe(0);
  const ids = [await h.create({ type: 'rect', x: 200, y: 200, w: 80, h: 80, text: '' }), await h.create({ type: 'rect', x: 400, y: 200, w: 80, h: 80, text: '' })];
  await expect(a.locator('.canvas .tl-shape')).toHaveCount(2);
  for (const id of ids) {
    const c = await screenPoint(a, id);
    await a.mouse.click(c.x, c.y);
    await a.keyboard.press('Delete');
  }
  await expect.poll(count).toBe(0);
  await a.keyboard.press('Control+z');
  await expect.poll(count).toBe(1);
  await a.keyboard.press('Control+z');
  await expect.poll(count).toBe(2);
});

test('phone layout, far away boards, and things a board cannot hold', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  await h.create({ type: 'sticky', x: 90000, y: -50000, w: 200, h: 200, text: 'far away' });
  const a = await openBoard(browser, s, s.owner_token);
  await expect(a.locator('.canvas .tl-shape').getByText('far away').first()).toBeInViewport();
  await a.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array([1])], 'x.png', { type: 'image/png' }));
    document.querySelector('.tl-canvas')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data, clientX: 400, clientY: 400 }));
  });
  await expect(a.getByTestId('board-notice')).toContainText('cannot be added');
  await a.setViewportSize({ width: 390, height: 750 });
  for (const name of ['Comments', 'AI', 'History', 'Tools', 'Share']) {
    const box = (await a.getByRole('button', { name, exact: true }).boundingBox())!;
    expect(box.x, name).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, name).toBeLessThanOrEqual(390);
  }
  await a.screenshot({ path: 'test-results/phone.png' });
  expect(pageErrors(a)).toEqual([]);
});
