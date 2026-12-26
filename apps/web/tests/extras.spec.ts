import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { evalSession, hooks, openBoard, pageErrors } from './canvas-helpers';

const more = (p: Page) => p.getByRole('button', { name: 'Tools', exact: true }).click();

test('both templates are added for everyone, beside the work that is there, and one undo removes each', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  await h.create({ type: 'rect', x: 0, y: 0, w: 300, h: 200, text: 'mine' });
  const [a, b, v] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.editor_token), openBoard(browser, s, s.viewer_token)]);
  const count = async () => (await h.list()).length;
  await more(a);
  await a.getByRole('button', { name: 'Retrospective' }).click();
  await expect.poll(count).toBe(11);
  const added = (await h.list()).filter((o) => o.text !== 'mine');
  expect(Math.min(...added.map((o) => o.x))).toBeGreaterThan(300);
  await expect(b.locator('.tl-shape[data-shape-type="frame"]')).toHaveCount(3);
  await more(a);
  await a.getByRole('button', { name: 'User journey' }).click();
  await expect.poll(count).toBe(11 + 28);
  await a.waitForTimeout(400);
  await a.screenshot({ path: 'test-results/template-journey.png' });
  await a.locator('.tl-container').focus();
  await a.keyboard.press('Control+z');
  await expect.poll(count).toBe(11);
  await expect(b.locator('.tl-shape[data-shape-type="frame"]')).toHaveCount(3);
  // the notes lie above their frame, also for someone who opens the board later
  await b.reload();
  await expect(b.locator('.tl-shape[data-shape-type="frame"]')).toHaveCount(3);
  const under = await b.evaluate(() => {
    const { editor } = (window as any).__mirroCanvas;
    const list = editor.getCurrentPageShapesSorted();
    const lastFrame = list.map((x: any) => x.type).lastIndexOf('frame');
    return list.slice(0, lastFrame).filter((x: any) => x.props.kind === 'sticky' && editor.getShapePageBounds(list[lastFrame]).collides(editor.getShapePageBounds(x))).length;
  });
  expect(under).toBe(0);
  await a.keyboard.press('Control+z');
  await expect.poll(count).toBe(1);
  await a.keyboard.press('Control+y');
  await expect.poll(count).toBe(11);
  // a viewer can export but not add
  await more(v);
  await expect(v.getByRole('button', { name: 'Picture (PNG)' })).toBeVisible();
  await expect(v.getByRole('button', { name: 'Retrospective' })).toHaveCount(0);
  await v.keyboard.press('Escape');
  await expect(v.getByRole('button', { name: 'Picture (PNG)' })).toHaveCount(0);
  for (const p of [a, b, v]) expect(pageErrors(p)).toEqual([]);
});

test('a board is exported as PNG, SVG and PDF, including what is out of view', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const from = await h.create({ type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'Seen note' });
  const to = await h.create({ type: 'ellipse', x: 400, y: 20, w: 220, h: 140, text: 'Oval', color: 'blue' });
  await h.create({ type: 'connector', x: 200, y: 90, w: 200, h: 0, text: 'goes to', fromId: from, toId: to });
  await h.create({ type: 'frame', x: 0, y: 300, w: 640, h: 260, text: 'A frame' });
  await h.create({ type: 'text', x: 40, y: 340, w: 400, h: 60, text: 'Plain <text> & signs' });
  await h.create({ type: 'rect', x: 6000, y: 100, w: 260, h: 120, text: 'Far away box' });
  const p = await openBoard(browser, s, s.viewer_token);
  const save = async (name: string) => {
    await more(p);
    const [d] = await Promise.all([p.waitForEvent('download', { timeout: 30_000 }), p.getByRole('button', { name }).click()]);
    const path = `test-results/export.${d.suggestedFilename().split('.').pop()}`;
    await d.saveAs(path);
    return { name: d.suggestedFilename(), data: readFileSync(path) };
  };
  const svg = await save('Drawing (SVG)');
  expect(svg.name).toMatch(/\.svg$/);
  // text is written in pieces, one per word or line
  const words = await p.evaluate((x) => new DOMParser().parseFromString(x, 'image/svg+xml').documentElement.textContent!.replace(/\s+/g, ' '), svg.data.toString('utf8'));
  for (const t of ['Seen note', 'Oval', 'goes to', 'A frame', 'Plain <text> & signs', 'Far away box']) expect(words.replace(/ /g, '')).toContain(t.replace(/ /g, ''));
  const png = await save('Picture (PNG)');
  expect(png.data.subarray(1, 4).toString()).toBe('PNG');
  expect(png.data.readUInt32BE(16)).toBeGreaterThan(6000);
  const pdf = await save('Document (PDF)');
  const text = pdf.data.toString('latin1');
  expect(text.startsWith('%PDF-1.4')).toBe(true);
  expect(Number(/startxref\n(\d+)/.exec(text)![1])).toBe(text.lastIndexOf('xref\n0 6'));
  expect(text).toContain('/MediaBox');
  expect(pageErrors(p)).toEqual([]);
});

test('exporting an empty board says so', async ({ browser, request }) => {
  const s = await evalSession(request);
  const p = await openBoard(browser, s, s.owner_token);
  await more(p);
  await p.getByRole('button', { name: 'Picture (PNG)' }).click();
  await expect(p.getByTestId('board-notice')).toContainText('nothing to export');
});

test('the AI reviews the design with comments on the shapes, live for everyone; a second editor takes them back', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  await h.create({ type: 'rect', x: 200, y: 200, w: 180, h: 100, text: 'Web app' });
  await h.create({ type: 'ellipse', x: 500, y: 200, w: 180, h: 100, text: 'Database' });
  await h.create({ type: 'ellipse', x: 500, y: 400, w: 180, h: 100, text: 'Cache' });
  const [a, b, c] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.editor_token), openBoard(browser, s, s.commenter_token)]);
  await c.getByRole('button', { name: /^Comments/ }).click();
  for (const p of [a, b]) await p.getByRole('button', { name: 'AI', exact: true }).click();
  await a.getByRole('button', { name: 'Review the design' }).click();
  const notes = c.getByTestId('comments-panel').getByTestId('comment');
  await expect(notes).toHaveCount(2, { timeout: 20_000 });
  await expect(notes.first()).toContainText('AI review');
  await expect(notes.filter({ hasText: 'Database' })).toHaveCount(1);
  await expect(c.getByTestId('comments-panel')).toContainText('Ellipse: Database');
  // an answered comment stays when the review is undone
  await notes.filter({ hasText: 'Cache' }).getByRole('button', { name: 'Reply' }).click();
  await c.getByLabel('Reply to AI review').fill('We can rebuild it');
  await c.getByLabel('Reply to AI review').press('Enter');
  await expect(notes).toHaveCount(3);
  const job = b.getByTestId('ai-job').first();
  await expect(job).toContainText('2 comments added');
  await job.getByRole('button', { name: 'Undo' }).click();
  await expect(b.getByTestId('ai-note')).toHaveText('Undone. 1 comment with replies stayed.');
  await expect(notes).toHaveCount(2);
  await expect(a.getByTestId('ai-job').first()).toHaveAttribute('data-status', 'undone', { timeout: 10_000 });
  await c.screenshot({ path: 'test-results/ai-review.png' });
  for (const p of [a, b, c]) expect(pageErrors(p)).toEqual([]);
});
