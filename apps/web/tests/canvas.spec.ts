import { expect, test } from '@playwright/test';
import { canvasShapes, drag, evalSession, hooks, openBoard, pageErrors, screenPoint } from './canvas-helpers';

// the canvas draws stickies, rects, ellipses and text with the light 'mirro' shape unless the build sets
// VITE_CANVAS_SHAPES=tldraw (src/canvas/speed/options.ts); run the tests with the same value
const LIGHT = process.env.VITE_CANVAS_SHAPES !== 'tldraw';
const TLDRAW_TYPE: Record<string, string> = LIGHT
  ? { sticky: 'mirro', rect: 'mirro', ellipse: 'mirro', text: 'mirro', frame: 'frame', connector: 'arrow' }
  : { sticky: 'note', rect: 'geo', ellipse: 'geo', text: 'text', frame: 'frame', connector: 'arrow' };

test('all six object types sync both ways, and move, resize and delete reach the other tab live', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const a = await openBoard(browser, s, s.editor_token);
  const b = await openBoard(browser, s, s.owner_token);

  // hooks -> canvas, on both tabs
  const ids: Record<string, string> = {};
  ids.frame = await h.create({ type: 'frame', x: -400, y: -300, w: 300, h: 200, text: 'Frame A' });
  ids.sticky = await h.create({ type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'hello' });
  ids.rect = await h.create({ type: 'rect', x: 300, y: 0, w: 160, h: 100, text: 'box' });
  ids.ellipse = await h.create({ type: 'ellipse', x: 600, y: 0, w: 120, h: 80, text: '' });
  ids.text = await h.create({ type: 'text', x: 0, y: 300, w: 200, h: 40, text: 'a label' });
  ids.connector = await h.create({ type: 'connector', x: 460, y: 50, w: 140, h: 0, text: '', fromId: ids.rect, toId: ids.ellipse });
  for (const p of [a, b]) {
    await expect.poll(async () => Object.keys(await canvasShapes(p)).length).toBe(6);
    const shapes = await canvasShapes(p);
    for (const [type, id] of Object.entries(ids)) expect(shapes[id]?.type, type).toBe(TLDRAW_TYPE[type]);
    expect(shapes[ids.rect]).toMatchObject({ x: 300, y: 0, w: 160, h: 100 });
  }

  // canvas -> hooks: the editor makes the same six types with tldraw's own API (what its tools call)
  await a.evaluate(() => {
    const { editor } = (window as any).__mirroCanvas;
    const rt = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
    editor.createShapes([
      { id: 'shape:c-note', type: 'note', x: 0, y: 600, props: { richText: rt('mine') } },
      { id: 'shape:c-rect', type: 'geo', x: 300, y: 600, props: { geo: 'rectangle', w: 100, h: 60 } },
      { id: 'shape:c-ell', type: 'geo', x: 500, y: 600, props: { geo: 'ellipse', w: 90, h: 90 } },
      { id: 'shape:c-text', type: 'text', x: 0, y: 900, props: { richText: rt('typed') } },
      { id: 'shape:c-frame', type: 'frame', x: 700, y: 600, props: { w: 200, h: 200, name: 'F' } },
      { id: 'shape:c-arrow', type: 'arrow', x: 0, y: 1000, props: { start: { x: 0, y: 0 }, end: { x: 100, y: 50 } } },
    ]);
  });
  await expect
    .poll(async () => Object.fromEntries((await h.list()).filter((o) => o.id.startsWith('c-')).map((o) => [o.id, o.type])))
    .toEqual({ 'c-note': 'sticky', 'c-rect': 'rect', 'c-ell': 'ellipse', 'c-text': 'text', 'c-frame': 'frame', 'c-arrow': 'connector' });
  const saved = await h.list();
  expect(saved.find((o) => o.id === 'c-note')!.text).toBe('mine');
  expect(saved.find((o) => o.id === 'c-rect')).toMatchObject({ x: 300, y: 600, w: 100, h: 60 });
  await expect.poll(async () => Object.keys(await canvasShapes(b)).length).toBe(12);

  // move with a real mouse drag on tab A
  await drag(a, await screenPoint(a, ids.rect), 100, 50);
  await expect.poll(async () => (await h.list()).find((o) => o.id === ids.rect)!.x).toBeCloseTo(400, -1);
  await expect.poll(async () => (await canvasShapes(b))[ids.rect].x).toBeCloseTo(400, -1);
  // the connector still points at the rect and the ellipse
  expect((await h.list()).find((o) => o.id === ids.connector)).toMatchObject({ fromId: ids.rect, toId: ids.ellipse });

  // resize with the bottom-right handle of the selected rect
  const before = (await canvasShapes(a))[ids.rect];
  await drag(a, await screenPoint(a, ids.rect, 1, 1), 60, 40);
  await expect.poll(async () => (await h.list()).find((o) => o.id === ids.rect)!.w).toBeGreaterThan(before.w + 30);
  await expect.poll(async () => (await canvasShapes(b))[ids.rect].w).toBeGreaterThan(before.w + 30);

  // a change through the hooks moves the shape on both tabs
  await h.patch(ids.sticky, { x: -100, text: 'patched' });
  for (const p of [a, b]) await expect.poll(async () => (await canvasShapes(p))[ids.sticky].x).toBe(-100);

  // delete: click to select, then the Delete key
  const pt = await screenPoint(a, ids.ellipse);
  await a.mouse.click(pt.x, pt.y);
  await a.keyboard.press('Delete');
  await expect.poll(async () => (await h.list()).some((o) => o.id === ids.ellipse)).toBe(false);
  await expect.poll(async () => ids.ellipse in (await canvasShapes(b))).toBe(false);

  expect(pageErrors(a)).toEqual([]);
  expect(pageErrors(b)).toEqual([]);
});

test('a shape drawn on this tab keeps its type and connectors when others change it', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const a = await openBoard(browser, s, s.editor_token);
  const rect = await h.create({ type: 'rect', x: 400, y: 0, w: 100, h: 100, text: '' });
  // a sticky made with tldraw's own API, as the note tool does
  await a.evaluate(() => (window as any).__mirroCanvas.editor.createShapes([{ id: 'shape:mine', type: 'note', x: 0, y: 0 }]));
  await expect.poll(async () => (await h.list()).some((o) => o.id === 'mine')).toBe(true);
  const conn = await h.create({ type: 'connector', x: 200, y: 50, w: 200, h: 0, text: '', fromId: 'mine', toId: rect });
  const bound = () =>
    a.evaluate((conn) => {
      const { editor } = (window as any).__mirroCanvas;
      return editor.getBindingsFromShape(`shape:${conn}`, 'arrow').map((b: { toId: string }) => b.toId.slice(6)).sort();
    }, conn);
  await expect.poll(bound).toEqual(['mine', rect].sort());

  // another client moves the sticky: it is updated in place, and the arrow stays attached
  await h.patch('mine', { x: -150, text: 'moved' });
  await expect.poll(async () => (await canvasShapes(a)).mine?.x).toBe(-150);
  expect((await canvasShapes(a)).mine.type).toBe('note');
  expect(await bound()).toEqual(['mine', rect].sort());
  expect((await h.list()).find((o) => o.id === conn)).toMatchObject({ fromId: 'mine', toId: rect });
  expect(pageErrors(a)).toEqual([]);
});

test('pan and zoom move the camera', async ({ browser, request }) => {
  const s = await evalSession(request);
  const p = await openBoard(browser, s, s.editor_token);
  const cam = () => p.evaluate(() => (window as any).__mirroCanvas.editor.getCamera());
  const c0 = await cam();
  await p.mouse.move(640, 500);
  await p.mouse.wheel(200, 120);
  await expect.poll(async () => (await cam()).x).not.toBe(c0.x);
  const z0 = (await cam()).z;
  await p.keyboard.down('Control');
  await p.mouse.wheel(0, -300);
  await p.keyboard.up('Control');
  await expect.poll(async () => (await cam()).z).toBeGreaterThan(z0);
  // space + drag pans as well, with no click first: the canvas takes keyboard focus when it opens
  const c1 = await cam();
  await p.keyboard.down('Space');
  await drag(p, { x: 600, y: 500 }, -150, -80);
  await p.keyboard.up('Space');
  await expect.poll(async () => (await cam()).x).not.toBe(c1.x);
});

test('viewers and commenters see live edits but cannot change the board', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const editor = await openBoard(browser, s, s.editor_token);
  const id = await h.create({ type: 'rect', x: 0, y: 0, w: 200, h: 150, text: 'keep' });

  for (const token of [s.viewer_token, s.commenter_token]) {
    const p = await openBoard(browser, s, token);
    await expect(p.getByTestId('read-only')).toBeVisible();
    await expect.poll(async () => (await canvasShapes(p))[id]?.x).toBe(0);

    await drag(p, await screenPoint(p, id), 150, 80);
    const pt = await screenPoint(p, id);
    await p.mouse.click(pt.x, pt.y);
    await p.keyboard.press('Delete');
    await p.mouse.dblclick(pt.x, pt.y);
    await p.keyboard.type('changed');
    await p.keyboard.press('Escape');
    await p.keyboard.press('r');
    await drag(p, { x: 900, y: 600 }, 100, 80);
    await p.waitForTimeout(500);
    expect(Object.keys(await canvasShapes(p))).toEqual([id]);
    expect((await canvasShapes(p))[id]).toMatchObject({ x: 0, y: 0 });

    // a modified client writing straight into its document: the server drops it
    await p.evaluate(() => {
      const { board } = (window as any).__mirroCanvas;
      board.doc.transact(() => board.objects.get(Array.from(board.objects.keys())[0]).set('x', 999), 'forged');
    });
    await p.waitForTimeout(500);
    expect((await h.list()).find((o) => o.id === id)).toMatchObject({ x: 0, text: 'keep' });

    // live edits from others still arrive
    await h.patch(id, { y: 40 });
    await expect.poll(async () => (await canvasShapes(p))[id].y).toBe(40);
    await expect.poll(async () => (await canvasShapes(editor))[id].y).toBe(40);
    await h.patch(id, { x: 0, y: 0 });
    expect(pageErrors(p)).toEqual([]);
  }
});

test('objects with missing or strange fields are skipped instead of crashing the canvas', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const forger = await openBoard(browser, s, s.editor_token);
  const viewer = await openBoard(browser, s, s.viewer_token);
  const good = await h.create({ type: 'rect', x: 0, y: 0, w: 100, h: 100, text: 'ok' });

  // live edits are not checked by the server: an editor's modified client can write anything
  await forger.evaluate((good) => {
    const { board } = (window as any).__mirroCanvas;
    const YMap = board.objects.constructor;
    const put = (id: string, fields: Record<string, unknown>) => {
      const m = new YMap();
      board.objects.set(id, m);
      for (const [k, v] of Object.entries(fields)) m.set(k, v);
    };
    board.doc.transact(() => {
      put('no-type', { x: 1, y: 1, w: 10, h: 10, text: '' });
      put('bad-type', { type: 'banana', x: 1, y: 1 });
      put('no-x', { type: 'rect', y: 1, w: 10, h: 10 });
      put('string-x', { type: 'rect', x: '12', y: 1 });
      put('nan', { type: 'rect', x: NaN, y: 1 });
      put('inf', { type: 'rect', x: Infinity, y: 1 });
      board.objects.set('not-a-map', 42);
      board.objects.set('array', ['x']);
      // drawable once fixed: odd sizes, wrong-type text and colour, odd references
      put('neg-size', { type: 'rect', x: 300, y: 0, w: -50, h: 0, text: 7, color: 'neon' });
      put('huge', { type: 'ellipse', x: 1e300, y: -1e300, w: 1e300, h: 'big' });
      put('no-size-sticky', { type: 'sticky', x: 600, y: 0, text: { nested: true } });
      put('self-connector', { type: 'connector', x: 0, y: 0, w: 50, h: 50, fromId: 'self-connector', toId: 'missing' });
      put('connector-to-connector', { type: 'connector', x: 0, y: 0, w: 50, h: 50, fromId: 'self-connector', toId: good });
      put('long-text', { type: 'text', x: 0, y: 400, w: 200, h: 40, text: 'x'.repeat(100_000) });
      put('frame-null-text', { type: 'frame', x: 900, y: 0, w: 100, h: 100, text: null, parentId: 12 });
    }, 'forged');
  }, good);

  const expected = [good, 'neg-size', 'huge', 'no-size-sticky', 'self-connector', 'connector-to-connector', 'long-text', 'frame-null-text'].sort();
  for (const p of [viewer, forger]) {
    await expect.poll(async () => Object.keys(await canvasShapes(p)).sort()).toEqual(expected);
    const shapes = await canvasShapes(p);
    expect(shapes['neg-size']).toMatchObject({ x: 300, w: 50, h: 1 });
    expect(shapes['no-size-sticky'].w).toBe(100);
  }

  // a broken object that gets fixed later appears, and a good object that gets broken disappears
  await forger.evaluate((good) => {
    const { board } = (window as any).__mirroCanvas;
    board.doc.transact(() => {
      board.objects.get('no-x').set('x', 5);
      board.objects.get(good).set('type', 'banana');
    }, 'forged');
  }, good);
  await expect.poll(async () => 'no-x' in (await canvasShapes(viewer))).toBe(true);
  await expect.poll(async () => good in (await canvasShapes(viewer))).toBe(false);

  // the canvas still works: a normal edit arrives, and a page reload opens the board again
  const after = await h.create({ type: 'sticky', x: 0, y: 700, w: 200, h: 200, text: 'still alive' });
  await expect.poll(async () => after in (await canvasShapes(viewer))).toBe(true);
  await viewer.reload();
  await expect(viewer.getByTestId('connection-status')).toHaveText('Live', { timeout: 90_000 });
  await viewer.waitForFunction(() => (window as any).__mirroCanvas?.binding);
  await viewer.evaluate(() => (window as any).__mirroCanvas.binding.loaded);
  expect(after in (await canvasShapes(viewer))).toBe(true);
  expect(pageErrors(viewer)).toEqual([]);
  expect(pageErrors(forger)).toEqual([]);
});

test('a dropped connection reconnects with a new ticket and keeps offline edits', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const p = await openBoard(browser, s, s.editor_token);
  const other = await openBoard(browser, s, s.owner_token);
  const tickets: string[] = [];
  const sockets: string[] = [];
  p.on('request', (r) => r.url().includes('/ticket') && tickets.push(r.url()));
  p.on('websocket', (ws) => sockets.push(ws.url()));

  // the server is unreachable for a moment: ticket requests fail, the socket drops
  await p.route('**/sync/*/ticket', (route) => route.abort());
  await p.evaluate(() => (window as any).__mirroCanvas.board.provider.ws.close());
  await expect(p.getByTestId('connection-status')).toHaveText('Offline, reconnecting…');
  await p.evaluate(() =>
    (window as any).__mirroCanvas.editor.createShape({ id: 'shape:offline', type: 'geo', x: 50, y: 50, props: { w: 80, h: 80 } }),
  );
  await p.waitForTimeout(800);
  expect((await h.list()).some((o) => o.id === 'offline')).toBe(false);

  await p.unroute('**/sync/*/ticket');
  await expect(p.getByTestId('connection-status')).toHaveText('Live', { timeout: 15_000 });
  await expect.poll(async () => (await h.list()).some((o) => o.id === 'offline')).toBe(true);
  await expect.poll(async () => 'offline' in (await canvasShapes(other))).toBe(true);
  // a new ticket for the new socket, and never the login token in the address
  expect(tickets.length).toBeGreaterThan(0);
  expect(sockets.length).toBeGreaterThan(0);
  for (const u of sockets) {
    expect(u).toMatch(/\?ticket=/);
    expect(u).not.toContain(s.editor_token);
  }
});

test('a role change while the board is open switches editing on and off', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const owner = { authorization: `Bearer ${s.owner_token}` };
  const me = await (await request.get('/api/me', { headers: { authorization: `Bearer ${s.editor_token}` } })).json();
  const p = await openBoard(browser, s, s.editor_token);
  const isReadonly = () => p.evaluate(() => (window as any).__mirroCanvas.editor.getIsReadonly());
  expect(await isReadonly()).toBe(false);

  const r = await request.patch(`/api/boards/${s.board_id}/members/${me.user.id}`, { headers: owner, data: { role: 'viewer' } });
  expect(r.status(), await r.text()).toBe(200);
  await expect(p.getByTestId('board-role')).toHaveText('viewer', { timeout: 15_000 });
  expect(await isReadonly()).toBe(true);
  await expect(p.getByTestId('read-only')).toBeVisible();

  await request.patch(`/api/boards/${s.board_id}/members/${me.user.id}`, { headers: owner, data: { role: 'editor' } });
  await expect(p.getByTestId('board-role')).toHaveText('editor', { timeout: 15_000 });
  expect(await isReadonly()).toBe(false);
  // editing works again (the server re-reads the role every 3 s)
  await p.waitForTimeout(3500);
  await p.evaluate(() =>
    (window as any).__mirroCanvas.editor.createShape({ id: 'shape:back', type: 'geo', x: 0, y: 0, props: { w: 80, h: 80 } }),
  );
  await expect.poll(async () => (await h.list()).some((o) => o.id === 'back')).toBe(true);

  // access removed: the server closes the connection and the page says so
  await request.delete(`/api/boards/${s.board_id}/members/${me.user.id}`, { headers: owner });
  await expect(p.getByText('You no longer have access to this board.')).toBeVisible({ timeout: 15_000 });
});

test('connectors keep their direction, frames do not capture shapes, locked shapes still follow others', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const a = await openBoard(browser, s, s.editor_token);
  const b = await openBoard(browser, s, s.viewer_token);

  // an arrow drawn up and to the left is stored with a negative w and h, and drawn the same way elsewhere
  await a.mouse.click(1000, 650);
  await a.keyboard.press('a');
  await drag(a, { x: 1000, y: 650 }, -200, -120);
  await expect.poll(async () => (await h.list()).filter((o) => o.type === 'connector').length).toBe(1);
  const arrow = (await h.list()).find((o) => o.type === 'connector')!;
  expect(arrow.w).toBeLessThan(-100);
  expect(arrow.h).toBeLessThan(-50);
  const end = () => b.evaluate((id) => (window as any).__mirroCanvas.editor.getShape(`shape:${id}`)?.props.end, arrow.id);
  await expect.poll(async () => (await end())?.x).toBeLessThan(-100);
  expect((await end()).y).toBeLessThan(-50);

  // a shape dropped on a frame stays on the page: moving the frame does not move it on any client
  const frame = await h.create({ type: 'frame', x: 100, y: 100, w: 400, h: 300, text: 'F' });
  const rect = await h.create({ type: 'rect', x: 650, y: 150, w: 80, h: 80, text: 'drop' });
  await expect.poll(async () => Object.keys(await canvasShapes(a))).toContain(rect);
  await a.keyboard.press('Escape');
  await a.keyboard.press('v');
  const from = await screenPoint(a, rect);
  const to = await screenPoint(a, frame);
  await drag(a, from, to.x - from.x, to.y - from.y);
  await expect.poll(async () => (await h.list()).find((o) => o.id === rect)!.x).toBeLessThan(500);
  const parent = await a.evaluate((id) => (window as any).__mirroCanvas.editor.getShape(`shape:${id}`).parentId, rect);
  expect(parent.startsWith('page:')).toBe(true);
  const placed = (await h.list()).find((o) => o.id === rect)!;
  await h.patch(frame, { x: 600 });
  await expect.poll(async () => (await canvasShapes(a))[frame].x).toBe(600);
  expect((await canvasShapes(a))[rect].x).toBeCloseTo(placed.x, 0);
  expect((await h.list()).find((o) => o.id === rect)!.x).toBeCloseTo(placed.x, 0);

  // a shape locked on one client still follows everyone else's changes there
  await a.evaluate((id) => (window as any).__mirroCanvas.editor.toggleLock([`shape:${id}`]), rect);
  await h.patch(rect, { x: 900, y: 500 });
  await expect.poll(async () => (await canvasShapes(a))[rect].x).toBe(900);
  expect(pageErrors(a)).toEqual([]);
  expect(pageErrors(b)).toEqual([]);
});
test('the board has one page: no page menu, and new pages or moves to them change nothing', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const a = await openBoard(browser, s, s.editor_token);
  await expect(a.locator('.tl-container')).toBeVisible();
  await expect(a.getByTestId('page-menu.button')).toHaveCount(0);
  const id = await h.create({ type: 'rect', x: 100, y: 100, w: 120, h: 80, text: 'stay' });
  await expect.poll(async () => Object.keys(await canvasShapes(a))).toContain(id);

  // what the page menu, "Duplicate page" in the command palette, "Move to page" and the page
  // shortcuts would do; maxPages: 1 stops createPage, so the second page is put into the store
  // directly to check that the bridge still keeps everything on the first page
  await a.evaluate((id) => {
    const { editor } = (window as any).__mirroCanvas;
    editor.createPage({ name: 'Page 2' });
    editor.duplicatePage(editor.getCurrentPageId());
    const first = editor.getPages()[0];
    editor.store.put([{ ...first, id: 'page:p2', name: 'Page 3', index: 'a9' }]);
    editor.moveShapesToPage([`shape:${id}`], 'page:p2');
    editor.setCurrentPage('page:p2');
  }, id);
  await a.waitForTimeout(500);
  const state = await a.evaluate(() => {
    const { editor } = (window as any).__mirroCanvas;
    return {
      pages: editor.getPages().length,
      current: editor.getCurrentPageId(),
      first: editor.getPages()[0].id,
      shapes: editor.getCurrentPageShapes().length,
    };
  });
  expect(state.pages).toBe(1);
  expect(state.current).toBe(state.first);
  expect(state.shapes).toBe(1);
  expect((await canvasShapes(a))[id]).toMatchObject({ x: 100, y: 100 });
  expect((await h.list()).filter((o) => o.text === 'stay')).toHaveLength(1);
  expect((await h.list()).find((o) => o.id === id)).toMatchObject({ x: 100, y: 100, text: 'stay' });
  expect(pageErrors(a)).toEqual([]);
});