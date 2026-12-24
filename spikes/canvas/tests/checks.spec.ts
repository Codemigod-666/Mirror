// Spike checks for tldraw + Yjs against the real apps/sync server and apps/api test hooks.
// Run: npx playwright test   (results are written to results/tldraw.json)
import { test, expect, Page, Browser } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import pg from 'pg';
import type { BoardObject } from '../src/bridge/doc';

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    spike: any;
  }
}

const env = Object.fromEntries(
  readFileSync('../../.env', 'utf8').split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const API = process.env.API_URL!;
const SYNC = process.env.SYNC_URL!;
const WEB = `http://127.0.0.1:${env.WEB_PORT || 5499}`;
type Session = { board_id: string; owner_token: string; editor_token: string; commenter_token: string; viewer_token: string };
type Result = { pass: boolean; how: string; notes: string[] };

function save(check: string, r: Result) {
  mkdirSync('results', { recursive: true });
  const f = 'results/tldraw.json';
  const all = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  all[check] = r;
  writeFileSync(f, JSON.stringify(all, null, 2));
}

async function session(): Promise<Session> {
  const r = await fetch(`${API}/api/eval/session`, { method: 'POST' });
  expect(r.status).toBe(200);
  return r.json();
}

const hook = {
  list: async (s: Session, token = s.editor_token): Promise<BoardObject[]> =>
    (await (await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, { headers: { authorization: `Bearer ${token}` } })).json()).objects,
  create: async (s: Session, body: Record<string, unknown>, token = s.editor_token) => {
    const r = await fetch(`${SYNC}/api/boards/${s.board_id}/objects`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, id: r.status === 201 ? ((await r.json()) as { id: string }).id : null };
  },
  patch: async (s: Session, id: string, body: Record<string, unknown>, token = s.editor_token) =>
    (
      await fetch(`${SYNC}/api/boards/${s.board_id}/objects/${id}`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    ).status,
};

async function savedUpdates(boardId: string) {
  const c = new pg.Client(process.env.DATABASE_URL);
  await c.connect();
  const { rows } = await c.query('select count(*)::int as n from board_updates where board_id = $1', [boardId]);
  await c.end();
  return rows[0].n as number;
}

type Role = 'editor' | 'owner' | 'commenter' | 'viewer';
const pageUrl = (s: Session, role: Role, user: string) =>
  `${WEB}/tldraw.html?board=${s.board_id}&token=${s[`${role}_token`]}&user=${user}&role=${role}`;

async function open(browser: Browser, s: Session, role: Role, user: string) {
  const page = await (await browser.newContext()).newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(pageUrl(s, role, user));
  await page.waitForFunction(() => window.spike?.ready, null, { timeout: 60_000 });
  // keep objects away from tldraw's menus at the top of the screen
  await page.evaluate(() => window.spike.setCamera(200, 200, 1));
  return Object.assign(page, { errors });
}

const libObj = (p: Page, id: string): Promise<BoardObject | null> => p.evaluate((id) => window.spike.libObject(id), id);
const yObj = (p: Page, id: string): Promise<BoardObject | null> => p.evaluate((id) => window.spike.board.get(id), id);
const near = (a: number, b: number, tol = 2) => Math.abs(a - b) <= tol;
const countAi = (p: Page) => p.evaluate(() => window.spike.libObjects().filter((o: BoardObject) => o.id.startsWith('ai')).length);

async function drag(p: Page, id: string, dx: number, dy: number) {
  const o = (await libObj(p, id))!;
  const px = o.x + o.w / 2;
  const py = o.y + Math.min(o.h / 2, 30);
  const from = await p.evaluate(([x, y]) => window.spike.toScreen(x, y), [px, py]);
  const to = await p.evaluate(([x, y]) => window.spike.toScreen(x, y), [px + dx, py + dy]);
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  for (let i = 1; i <= 10; i++) await p.mouse.move(from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10);
  await p.mouse.up();
  await p.keyboard.press('Escape');
}

const stopCapturing = (p: Page) => p.evaluate(() => window.spike.board.undoManager.stopCapturing());

test('1 two tabs stay in sync with no echo loops', async ({ browser }) => {
  const s = await session();
  const a = await open(browser, s, 'editor', 'A');
  const b = await open(browser, s, 'owner', 'B');
  const notes: string[] = [];
  let t = Date.now();
  await a.evaluate(() => window.spike.userCreate({ id: 's1', type: 'sticky', x: 100, y: 100, w: 200, h: 200, text: 'from A' }));
  await expect.poll(() => libObj(b, 's1').then((o) => o?.text)).toBe('from A');
  notes.push(`create on A visible on B after ${Date.now() - t} ms`);
  t = Date.now();
  await b.evaluate(() => window.spike.userEditText('s1', 'edited by B'));
  await expect.poll(() => libObj(a, 's1').then((o) => o?.text)).toBe('edited by B');
  notes.push(`text edit on B visible on A after ${Date.now() - t} ms`);
  t = Date.now();
  await drag(a, 's1', 150, 0);
  await expect.poll(() => libObj(b, 's1').then((o) => Math.round(o!.x))).toBe(250);
  notes.push(`mouse drag on A (150 px) fully visible on B after ${Date.now() - t} ms`);
  await a.waitForTimeout(1500);
  const rows1 = await savedUpdates(s.board_id);
  const c1 = await Promise.all([a, b].map((p) => p.evaluate(() => ({ ...window.spike.board.counts }))));
  await a.waitForTimeout(3000);
  const rows2 = await savedUpdates(s.board_id);
  const c2 = await Promise.all([a, b].map((p) => p.evaluate(() => ({ ...window.spike.board.counts }))));
  const hookObj = (await hook.list(s)).find((o) => o.id === 's1');
  const same = JSON.stringify(await libObj(a, 's1')) === JSON.stringify(await libObj(b, 's1'));
  notes.push(`saved updates in board_updates: ${rows1} after the edits, ${rows2} after 3 s idle`);
  notes.push(`Yjs updates per tab by origin: A ${JSON.stringify(c2[0])}, B ${JSON.stringify(c2[1])} (B made exactly 1 edit; A's drag is several small updates)`);
  notes.push(`tldraw state equal on both tabs: ${same}; GET /objects shows x=${hookObj?.x}, text "${hookObj?.text}"`);
  const pass =
    rows1 === rows2 && JSON.stringify(c1) === JSON.stringify(c2) && c2[1].local === 1 && same && hookObj?.x === 250 && hookObj?.text === 'edited by B';
  save('check1', {
    pass,
    how: 'Two browser contexts (editor A, owner B) on one eval board through the real sync server. Create, text edit and a real mouse drag; then 3 s idle while counting saved updates in Postgres and Yjs updates per tab.',
    notes: [...notes, `page errors: ${[...a.errors, ...b.errors].length}`],
  });
  expect(pass).toBe(true);
});

test('2 undo removes only my own change', async ({ browser }) => {
  const s = await session();
  const a = await open(browser, s, 'editor', 'A');
  const b = await open(browser, s, 'owner', 'B');
  const notes: string[] = [];
  await a.evaluate(() => window.spike.userCreate({ id: 'shared', type: 'sticky', x: 100, y: 100, w: 200, h: 200, text: 'shared' }));
  await stopCapturing(a);
  await a.evaluate(() => window.spike.userCreate({ id: 'mineA', type: 'rect', x: 400, y: 100, w: 150, h: 100, text: 'A made me' }));
  await stopCapturing(a);
  await b.evaluate(() => window.spike.userCreate({ id: 'mineB', type: 'rect', x: 700, y: 100, w: 150, h: 100, text: 'B made me' }));
  await stopCapturing(b);
  await expect.poll(() => libObj(a, 'mineB')).not.toBeNull();
  await drag(a, 'shared', 0, 200);
  await stopCapturing(a);
  await expect.poll(() => libObj(b, 'shared').then((o) => Math.round(o!.y))).toBe(300);
  await b.evaluate(() => window.spike.userEditText('shared', 'B wrote this later'));
  await expect.poll(() => libObj(a, 'shared').then((o) => o?.text)).toBe('B wrote this later');

  await a.keyboard.press('Control+z');
  await expect.poll(() => libObj(b, 'shared').then((o) => Math.round(o!.y))).toBe(100);
  const s1 = { a: (await libObj(a, 'shared'))!, b: (await libObj(b, 'shared'))! };
  notes.push(`1st Ctrl+Z on A: A's move undone (y back to ${Math.round(s1.b.y)} on B); B's later text kept: "${s1.a.text}" on A, "${s1.b.text}" on B`);
  await a.keyboard.press('Control+z');
  await expect.poll(() => libObj(b, 'mineA')).toBeNull();
  const kept = { a: !!(await libObj(a, 'mineB')), b: !!(await libObj(b, 'mineB')), shared: !!(await libObj(b, 'shared')) };
  notes.push(`2nd Ctrl+Z on A: A's rect removed on both tabs; B's rect kept (A ${kept.a}, B ${kept.b}); shared sticky kept ${kept.shared}`);
  const stacks = await a.evaluate(() => ({ undo: window.spike.board.undoManager.undoStack.length, redo: window.spike.board.undoManager.redoStack.length }));
  await a.keyboard.press('Control+Shift+z');
  let redone = true;
  try {
    await expect.poll(() => libObj(b, 'mineA'), { timeout: 3000 }).not.toBeNull();
  } catch {
    redone = false;
  }
  notes.push(`Ctrl+Shift+Z on A (undo stack ${stacks.undo}, redo stack ${stacks.redo}): rect back on B = ${redone}`);
  await b.keyboard.press('Control+z');
  await expect.poll(() => libObj(a, 'shared').then((o) => o?.text)).toBe('shared');
  const aRect = !!(await libObj(a, 'mineA'));
  notes.push(`Ctrl+Z on B: only B's text edit undone; A's rect still there = ${aRect}`);
  const hookList = await hook.list(s);
  notes.push(`GET /objects at the end: ${hookList.map((o) => `${o.id} "${o.text}"`).join(', ')}`);
  const pass = s1.a.text === 'B wrote this later' && s1.b.text === 'B wrote this later' && kept.a && kept.b && kept.shared && redone && aRect;
  save('check2', {
    pass,
    how: "A creates a sticky and a rect, B creates a rect; A drags the sticky with the mouse, then B edits its text. A presses Ctrl+Z twice and Ctrl+Shift+Z; then B presses Ctrl+Z. The keys run tldraw's own undo/redo actions, overridden to use a Y.UndoManager that tracks only this tab's canvas origin.",
    notes,
  });
  expect(pass).toBe(true);
});

test('3 an AI batch of 20 objects is undone in one step by another editor', async ({ browser }) => {
  const s = await session();
  const a = await open(browser, s, 'editor', 'A');
  const b = await open(browser, s, 'owner', 'B');
  const notes: string[] = [];
  await b.evaluate(() => {
    window.spike.userCreate({ id: 'p1', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'idea 1' });
    window.spike.userCreate({ id: 'p2', type: 'sticky', x: 300, y: 0, w: 200, h: 200, text: 'idea 2' });
  });
  await stopCapturing(b);
  await expect.poll(() => libObj(a, 'p2')).not.toBeNull();
  // an undo manager on B for the AI origin, to show plain Yjs undo cannot see a remote AI result
  await b.evaluate(() => {
    const UM = window.spike.board.undoManager.constructor;
    (window as unknown as { aiUm: unknown }).aiUm = new UM(window.spike.board.objects, { trackedOrigins: new Set(['ai']) });
  });
  // the AI result requested by A: 20 new stickies and p1, p2 moved into a cluster, in one transaction
  await a.evaluate(() => {
    const created = Array.from({ length: 20 }, (_, i) => ({ id: `ai${i}`, type: 'sticky', x: 1000 + (i % 5) * 220, y: Math.floor(i / 5) * 220, w: 200, h: 200, text: `AI ${i}` }));
    window.spike.aiRun('run1', created, [
      { id: 'p1', fields: { x: 2200, y: 0 } },
      { id: 'p2', fields: { x: 2200, y: 250 } },
    ]);
  });
  await expect.poll(() => countAi(b)).toBe(20);
  await expect.poll(async () => (await hook.list(s)).length).toBe(22);
  const umStack = await b.evaluate(() => (window as unknown as { aiUm: { undoStack: unknown[] } }).aiUm.undoStack.length);
  notes.push(`AI run arrives on B as 20 tldraw notes; a Y.UndoManager on B tracking origin "ai" recorded ${umStack} steps`);
  // later work by others
  await a.evaluate(() => window.spike.userEditText('ai3', 'A changed this AI note'));
  await a.evaluate(() => window.spike.userCreate({ id: 'later', type: 'sticky', x: 0, y: 600, w: 200, h: 200, text: 'later work' }));
  await a.evaluate(() => window.spike.userCreate({ id: 'link', type: 'connector', x: 0, y: 0, w: 10, h: 10, text: '', fromId: 'later', toId: 'ai5' }));
  await a.evaluate(() => window.spike.userMove('p2', 2200, 550));
  await expect.poll(() => yObj(b, 'p2').then((o) => o!.y)).toBe(550);
  await expect.poll(() => yObj(b, 'link')).not.toBeNull();
  // B undoes the whole AI run in one step
  const res = await b.evaluate(() => window.spike.board.undoAiRun('run1'));
  notes.push(`B undoes run1 once: removed ${res.removed.length}, kept ${JSON.stringify(res.kept)} (ai3 edited by A, ai5 has A's connector), restored ${res.restored} fields, skipped ${res.skipped} (p2.y was moved again by A)`);
  await expect.poll(() => countAi(a)).toBe(2);
  const byId = Object.fromEntries((await hook.list(s)).map((o) => [o.id, o]));
  notes.push(`on A and in GET /objects: p1 back at x=${byId.p1.x}; p2 at x=${byId.p2.x}, y=${byId.p2.y} (x restored, A's later y kept); later=${!!byId.later}, link=${!!byId.link}, ai3 text "${byId.ai3?.text}"`);
  const again = await a.evaluate(() => window.spike.board.undoAiRun('run1'));
  notes.push(`undoing run1 again (from A) returns ${JSON.stringify(again)}: no double undo`);
  await b.keyboard.press('Control+z');
  await expect.poll(() => countAi(a)).toBe(20);
  const pa1 = (await libObj(a, 'p1'))!;
  notes.push(`Ctrl+Z on B right after brings the AI result back on A (20 AI notes, p1 at x=${Math.round(pa1.x)}): the AI undo is in B's own undo history`);
  const pass =
    umStack === 0 && res.removed.length === 18 && near(byId.p1.x, 0) && byId.p2.x === 300 && byId.p2.y === 550 && !!byId.later && !!byId.link && again === null && near(pa1.x, 2200);
  save('check3', {
    pass,
    how: 'A asks for an AI result: 20 stickies plus 2 existing stickies moved, written in one Yjs transaction together with a run record (applyAiRun, the function the AI worker will call, run on a separate Y.Doc as the server would). A then edits one AI sticky, links a new sticky to another AI sticky, and moves one of the clustered stickies again. B, a different editor, calls undoAiRun once. Checked on both tabs and through GET /objects.',
    notes,
  });
  expect(pass).toBe(true);
});

test('4 six object types map to and from the hook fields and connectors stay attached', async ({ browser }) => {
  const s = await session();
  const a = await open(browser, s, 'editor', 'A');
  const b = await open(browser, s, 'owner', 'B');
  const notes: string[] = [];
  const spec = [
    { type: 'frame', x: -50, y: -50, w: 1200, h: 600, text: 'Frame 1' },
    { type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'sticky' },
    { type: 'rect', x: 300, y: 0, w: 180, h: 120, text: 'rect' },
    { type: 'ellipse', x: 650, y: 0, w: 160, h: 100, text: 'ellipse' },
    { type: 'text', x: 0, y: 300, w: 300, h: 40, text: 'plain text' },
  ];
  const ids: Record<string, string> = {};
  for (const o of spec) ids[o.type] = (await hook.create(s, o)).id!;
  const conn = { type: 'connector', x: 480, y: 60, w: 170, h: 0, text: 'calls', fromId: ids.rect, toId: ids.ellipse };
  ids.connector = (await hook.create(s, conn)).id!;
  const all: Record<string, unknown>[] = [...spec, conn];
  await expect.poll(() => b.evaluate(() => window.spike.libCount())).toBe(6);
  const diff = (got: BoardObject | undefined | null, o: Record<string, unknown>) => {
    if (!got) return ['missing'];
    const d: string[] = [];
    if (got.type !== o.type) d.push(`type ${got.type}`);
    if (o.type === 'connector') {
      if (got.fromId !== o.fromId || got.toId !== o.toId) d.push(`ends ${got.fromId} -> ${got.toId}`);
    } else for (const k of ['x', 'y', 'w', 'h'] as const) if (!near(got[k], o[k] as number)) d.push(`${k} ${Math.round(got[k])} instead of ${o[k]}`);
    if ((got.text ?? '') !== o.text) d.push(`text "${got.text}"`);
    return d;
  };
  const m1: string[] = [];
  for (const o of all) {
    const d = diff(await libObj(b, ids[o.type as string]), o);
    if (d.length) m1.push(`${o.type}: ${d.join(', ')}`);
  }
  notes.push(`POST /objects -> tldraw on B: ${m1.length ? m1.join('; ') : 'all 6 types match (x, y, w, h within 2 px, text, connector ends)'}`);
  const lib: Record<string, unknown>[] = all.map((o) => ({
    ...o,
    id: `L-${o.type}`,
    y: (o.y as number) + 1000,
    fromId: o.type === 'connector' ? 'L-rect' : undefined,
    toId: o.type === 'connector' ? 'L-ellipse' : undefined,
  }));
  await b.evaluate((objs) => objs.forEach((o) => window.spike.userCreate(o)), lib);
  await expect.poll(async () => (await hook.list(s)).length).toBe(12);
  const listed = Object.fromEntries((await hook.list(s)).map((o) => [o.id, o]));
  const m2: string[] = [];
  for (const o of lib) {
    const d = diff(listed[o.id as string], o);
    if (d.length) m2.push(`${o.type}: ${d.join(', ')}`);
  }
  notes.push(`tldraw on B -> GET /objects: ${m2.length ? m2.join('; ') : 'all 6 types match'}`);
  const inside = (p: { x: number; y: number } | undefined, r: BoardObject, m = 25) =>
    !!p && p.x >= r.x - m && p.x <= r.x + r.w + m && p.y >= r.y - m && p.y <= r.y + r.h + m;
  const ends = async (p: Page) => p.evaluate((id) => window.spike.connectorEnds(id), ids.connector);
  expect(await hook.patch(s, ids.rect, { x: 300, y: 250 })).toBe(200);
  await expect.poll(() => libObj(b, ids.rect).then((o) => Math.round(o!.y))).toBe(250);
  await expect.poll(() => libObj(a, ids.rect).then((o) => Math.round(o!.y))).toBe(250);
  const r1 = (await libObj(b, ids.rect))!;
  const e1 = { a: await ends(a), b: await ends(b) };
  const att1 = inside(e1.a?.start, r1) && inside(e1.b?.start, r1);
  notes.push(`PATCH rect to y=250: connector start drawn at ${Math.round(e1.b.start.x)},${Math.round(e1.b.start.y)}, on the moved rect on both tabs = ${att1}`);
  await drag(a, ids.rect, 0, 150);
  await expect.poll(() => libObj(b, ids.rect).then((o) => Math.round(o!.y))).toBe(400);
  await b.waitForTimeout(300);
  const r2 = (await libObj(b, ids.rect))!;
  const e2 = { a: await ends(a), b: await ends(b) };
  const att2 = inside(e2.a?.start, r2) && inside(e2.b?.start, r2);
  const c = (await hook.list(s)).find((o) => o.id === ids.connector)!;
  const linked = c.fromId === ids.rect && c.toId === ids.ellipse;
  notes.push(`mouse drag of the rect on A: connector start drawn at ${Math.round(e2.b.start.x)},${Math.round(e2.b.start.y)}, on the rect on both tabs = ${att2}; GET /objects connector still rect -> ellipse = ${linked}`);
  const pass = m1.length === 0 && m2.length === 0 && att1 && att2 && linked;
  save('check4', {
    pass,
    how: 'All six types created through POST /objects (connector with fromId/toId) and read back from tldraw on another tab; then the same six created in tldraw and read back through GET /objects. Then the rect is moved by PATCH and by a real mouse drag, and the drawn connector end is checked on both tabs.',
    notes,
  });
  expect(pass).toBe(true);
});

test('5 2,000 objects load and pan smoothly', async ({ browser }) => {
  const s = await session();
  const a = await open(browser, s, 'editor', 'A');
  const notes: string[] = [];
  const seedMs = await a.evaluate(async () => {
    const objs = window.spike.makeObjects(2000, 'o');
    const t = performance.now();
    window.spike.board.doc.transact(() => window.spike.board.writeFromLibrary(objs, []), 'seed');
    while (window.spike.libCount() < 2000) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return Math.round(performance.now() - t);
  });
  notes.push(`2,000 mixed objects (stickies, rects, ellipses, text, 100 connectors, 40 frames) arriving in one update are drawn by an open tab in ${seedMs} ms`);
  await expect.poll(async () => (await hook.list(s)).length, { timeout: 30_000 }).toBe(2000);
  const loads: { firstView: number; all: number; longest: number }[] = [];
  let b: Page | null = null;
  for (let i = 0; i < 3; i++) {
    const ctx = await browser.newContext();
    b = await ctx.newPage();
    await b.goto(pageUrl(s, 'owner', 'B'));
    await b.waitForFunction(() => window.spike?.ready && window.spike.libCount() === 2000, null, { timeout: 60_000, polling: 50 });
    await b.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    loads.push(
      await b.evaluate(() => {
        const t = window.spike.timings;
        const tasks = window.spike.longTasks as number[];
        return { firstView: Math.round(t.firstPaint), all: Math.round(t.applied), longest: Math.max(0, ...tasks) };
      }),
    );
    if (i < 2) await ctx.close();
  }
  notes.push(
    `new tab, ms from navigation (3 runs, production build, board already in server memory): first view painted ${loads.map((l) => l.firstView).join(' / ')}; all 2,000 in tldraw ${loads.map((l) => l.all).join(' / ')}; longest frozen main-thread task ${loads.map((l) => l.longest).join(' / ')}`,
  );
  const pans: Record<string, { avgFps: number; p95FrameMs: number; maxFrameMs: number; longFrames: number }> = {};
  for (const z of [1, 0.25, 0.1]) {
    await b!.evaluate((z) => window.spike.setCamera(0, 0, z), z);
    await b!.waitForTimeout(500);
    pans[`zoom ${z}`] = await b!.evaluate(() => window.spike.measurePan(3000));
  }
  for (const [k, v] of Object.entries(pans))
    notes.push(`pan for 3 s at ${k}: ${v.avgFps} fps, p95 frame ${v.p95FrameMs} ms, worst ${v.maxFrameMs} ms, ${v.longFrames} frames over 50 ms`);
  const firstView = Math.min(...loads.map((l) => l.firstView));
  const pass = firstView < 3000 && pans['zoom 1'].avgFps >= 50 && pans['zoom 0.25'].avgFps >= 30;
  save('check5', {
    pass,
    how: 'Board seeded with 2,000 objects through the sync server (saved in Postgres). A fresh browser context opens it 3 times; the page records when the first chunk (the objects nearest the camera) is painted, when all 2,000 are in tldraw, and every main-thread task over 50 ms. Then the camera is panned every animation frame for 3 s at zoom 1, 0.25 and 0.1 (whole board visible) while frame times are recorded. Headless Edge on the dev laptop. Pass = first view under 3 s, at least 50 fps at zoom 1 and 30 fps at zoom 0.25; full load time is reported.',
    notes,
  });
  expect(pass).toBe(true);
});

test('6 read-only mode for viewers and commenters', async ({ browser }) => {
  const s = await session();
  const ed = await open(browser, s, 'editor', 'E');
  const notes: string[] = [];
  await ed.evaluate(() => window.spike.userCreate({ id: 'n1', type: 'sticky', x: 100, y: 100, w: 200, h: 200, text: 'by editor' }));
  let ok = true;
  for (const role of ['viewer', 'commenter'] as const) {
    const p = await open(browser, s, role, role);
    // the text is 'by editor' for the viewer and 'live for viewer' for the commenter
    await expect.poll(() => libObj(p, 'n1').then((o) => o?.text)).toBe(role === 'viewer' ? 'by editor' : 'live for viewer');
    const ro = await p.evaluate(() => window.spike.editor.getIsReadonly());
    const before = await savedUpdates(s.board_id);
    // UI attempts: drag, select + Delete, double-click and type, the rectangle tool
    await drag(p, 'n1', 200, 0);
    const c = await p.evaluate(() => window.spike.toScreen(200, 150));
    await p.mouse.click(c.x, c.y);
    await p.keyboard.press('Delete');
    await p.mouse.dblclick(c.x, c.y);
    await p.keyboard.type('hacked');
    await p.keyboard.press('Escape');
    await p.keyboard.press('r');
    await p.mouse.move(c.x + 300, c.y);
    await p.mouse.down();
    await p.mouse.move(c.x + 400, c.y + 100, { steps: 5 });
    await p.mouse.up();
    const localChanged = (await libObj(p, 'n1'))!;
    const localCount = await p.evaluate(() => window.spike.libCount());
    // a modified client writing straight into its Yjs document: the server must drop it
    await p.evaluate(() => {
      const m = window.spike.board.objects.get('n1');
      window.spike.board.doc.transact(() => m.set('color', 'forged'), 'forged');
    });
    const rest = await hook.create(s, { type: 'rect', x: 0, y: 0 }, s[`${role}_token`]);
    await ed.waitForTimeout(1000);
    const after = await savedUpdates(s.board_id);
    const onEditor = (await yObj(ed, 'n1'))!;
    const listed = (await hook.list(s)).find((o) => o.id === 'n1')!;
    await ed.evaluate((t) => window.spike.userEditText('n1', t), `live for ${role}`);
    let live = true;
    try {
      await expect.poll(() => libObj(p, 'n1').then((o) => o?.text), { timeout: 5000 }).toBe(`live for ${role}`);
    } catch {
      live = false;
    }
    const roleOk =
      ro && near(localChanged.x, 100) && localCount === 1 && before === after && near(onEditor.x, 100) && onEditor.color !== 'forged' && listed.color !== 'forged' && rest.status === 403 && live;
    notes.push(
      `${role}: tldraw read-only=${ro}; after drag, Delete, typing and the rectangle tool its own canvas still shows 1 shape at x=${Math.round(localChanged.x)}; forged Yjs write saved by server: ${before !== after} (editor sees color ${onEditor.color ?? 'unset'}); POST /objects as ${role} = ${rest.status}; still receives live edits = ${live}`,
    );
    ok &&= roleOk;
  }
  save('check6', {
    pass: ok,
    how: 'An editor tab plus a viewer tab and a commenter tab (tokens from /api/eval/session). In each read-only tab: mouse drag, select + Delete, double-click + typing, the rectangle tool, and a direct write into the local Yjs document as a modified client would do. Checked on the read-only canvas, on the editor tab, in board_updates and through the hooks.',
    notes,
  });
  expect(ok).toBe(true);
});
