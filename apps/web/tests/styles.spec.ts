import { expect, test, type Page } from '@playwright/test';
import { drag, evalSession, hooks, openBoard, pageErrors, screenPoint } from './canvas-helpers';

const pick = (p: Page, id: string) => p.getByTestId(id).click();
// the look of a shape as this browser has it, under the same names for tldraw's own and the light shapes
const look = (p: Page, id: string) =>
  p.evaluate((id) => {
    const s = (window as any).__mirroCanvas.editor.getShape(`shape:${id}`);
    const { dash, fill, size, font, align, textAlign, verticalAlign, bend, arrowheadStart } = s.props;
    return JSON.parse(JSON.stringify({ dash, fill, size, font, align: align ?? textAlign, verticalAlign, bend, arrowheadStart, opacity: s.opacity }));
  }, id);

test('the look of a shape reaches the other person, both ways, and survives a reload', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const [a, b] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.editor_token)]);
  await a.keyboard.press('r');
  await drag(a, { x: 300, y: 250 }, 220, 160);
  await expect.poll(async () => (await h.list()).length).toBe(1);
  const id = (await h.list())[0]!.id;
  await pick(a, 'style.dash.dotted');
  await pick(a, 'style.fill.solid');
  await pick(a, 'style.size.xl');
  const box = b.locator('.mirro-rect');
  await expect(box).toHaveCSS('border-top-style', 'dotted');
  await expect(box).toHaveCSS('border-top-width', '10px');
  expect(await look(b, id)).toMatchObject({ dash: 'dotted', fill: 'solid', size: 'xl' });

  // the other person edits the text: the alignment settings are there and work
  const c = await screenPoint(b, id);
  await b.mouse.dblclick(c.x, c.y);
  await b.keyboard.type('Hello');
  await expect(b.getByTestId('style.align.end')).toBeVisible();
  await b.getByTestId('style.align.end').click();
  await b.keyboard.press('Escape');
  // the letters really are at the right side, for both
  const gap = async (p: Page) => {
    const shape = (await p.locator('.canvas .tl-shape').first().boundingBox())!;
    const words = (await p.locator('.canvas .tl-shape').getByText('Hello', { exact: true }).first().boundingBox())!;
    return Math.round(shape.x + shape.width - words.x - words.width);
  };
  await expect.poll(() => gap(b)).toBeLessThan(40);
  await expect.poll(() => gap(a)).toBeLessThan(40);
  await b.screenshot({ path: 'test-results/styles-b.png' });
  await expect.poll(() => look(a, id)).toMatchObject({ align: 'end', dash: 'dotted' });
  await expect(a.locator('.canvas')).toContainText('Hello');
  await a.screenshot({ path: 'test-results/styles-a.png' });

  // undo takes one setting back for everyone
  await b.keyboard.press('Control+z');
  await expect.poll(() => look(a, id)).toMatchObject({ align: 'middle' });
  await b.keyboard.press('Control+y');
  await expect.poll(() => look(a, id)).toMatchObject({ align: 'end' });

  const again = await openBoard(browser, s, s.owner_token);
  expect(await look(again, id)).toMatchObject({ dash: 'dotted', fill: 'solid', size: 'xl', align: 'end' });
  expect([...pageErrors(a), ...pageErrors(b)]).toEqual([]);
});

test('sticky notes and text offer only settings that show, and arrows keep their look', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const note = await h.create({ type: 'sticky', x: 100, y: 200, w: 180, h: 160, text: 'Note' });
  const text = await h.create({ type: 'text', x: 400, y: 200, w: 200, h: 40, text: 'Words' });
  const [a, b] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.editor_token)]);
  for (const [id, valign] of [[note, 1], [text, 0]] as const) {
    const p = await screenPoint(a, id, 0.2, 0.5);
    await a.mouse.click(p.x, p.y);
    await expect(a.getByTestId('style.size.l')).toBeVisible();
    await expect(a.getByTestId('style.dash.dotted')).toHaveCount(0);
    await expect(a.getByTestId('style.align.end')).toHaveCount(1);
    await expect(a.getByTestId('style.verticalAlign')).toHaveCount(valign);
    await a.getByTestId('style.size.l').click();
    await expect.poll(() => look(b, id)).toMatchObject({ size: 'l' });
    await a.keyboard.press('Escape');
  }
  await a.keyboard.press('a');
  await drag(a, { x: 200, y: 550 }, 300, 60);
  await expect.poll(async () => (await h.list()).length).toBe(3);
  const arrow = (await h.list()).find((o) => o.type === 'connector')!.id;
  await pick(a, 'style.dash.dashed');
  await a.evaluate((id) => (window as any).__mirroCanvas.editor.updateShape({ id: `shape:${id}`, type: 'arrow', opacity: 0.5, props: { bend: 60, arrowheadStart: 'dot' } }), arrow);
  await expect.poll(() => look(b, arrow)).toMatchObject({ dash: 'dashed', bend: 60, arrowheadStart: 'dot', opacity: 0.5 });
});

test('the order of overlapping shapes is the same for everyone and after a reload', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const [a, b] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.editor_token)]);
  for (const x of [300, 350, 400]) {
    await a.keyboard.press('r');
    await drag(a, { x, y: 250 }, 150, 100);
    await a.keyboard.press('Escape');
  }
  await expect.poll(async () => (await h.list()).length).toBe(3);
  const order = (p: Page) => p.evaluate(() => (window as any).__mirroCanvas.editor.getCurrentPageShapesSorted().map((x: any) => x.id));
  await expect.poll(async () => (await order(b)).length).toBe(3);
  const before = await order(a);
  expect(await order(b)).toEqual(before);
  await a.evaluate((id) => (window as any).__mirroCanvas.editor.sendToBack([id]), before[2]);
  const after = [before[2], before[0], before[1]];
  await expect.poll(() => order(b)).toEqual(after);
  // a frame drawn around them goes behind them
  await b.keyboard.press('f');
  await drag(b, { x: 250, y: 200 }, 400, 250);
  await expect.poll(async () => (await order(a)).length).toBe(4);
  expect((await order(a)).slice(1)).toEqual(after);
  expect(await order(await openBoard(browser, s, s.viewer_token))).toEqual(await order(b));
});
