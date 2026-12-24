// Shared helpers for the canvas browser tests. They use the eval test hook (POST /api/eval/session,
// EVAL_MODE=1 in .env), the object test hooks and, in development builds, window.__mirroCanvas.
import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';

export type Session = { board_id: string; owner_token: string; editor_token: string; commenter_token: string; viewer_token: string };
export type Obj = { id: string; type: string; x: number; y: number; w: number; h: number; text: string; fromId?: string | null; toId?: string | null };

export async function evalSession(request: APIRequestContext): Promise<Session> {
  const r = await request.post('/api/eval/session');
  expect(r.status(), 'EVAL_MODE=1 must be set in .env for the canvas tests').toBe(200);
  return r.json();
}

export const hooks = (request: APIRequestContext, s: Session, token = s.owner_token) => {
  const headers = { authorization: `Bearer ${token}` };
  return {
    async list(): Promise<Obj[]> {
      const r = await request.get(`/api/boards/${s.board_id}/objects`, { headers });
      expect(r.status()).toBe(200);
      return (await r.json()).objects;
    },
    async create(o: Record<string, unknown>): Promise<string> {
      const r = await request.post(`/api/boards/${s.board_id}/objects`, { headers, data: o });
      expect(r.status(), await r.text()).toBe(201);
      return (await r.json()).id;
    },
    async patch(id: string, f: Record<string, unknown>) {
      const r = await request.patch(`/api/boards/${s.board_id}/objects/${id}`, { headers, data: f });
      expect(r.status(), await r.text()).toBe(200);
    },
  };
};

// opens the board page logged in with the given token and waits until the canvas is live
export async function openBoard(browser: Browser, s: Session, token: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript((t) => localStorage.setItem('mirro_token', t), token);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as Page & { errors: string[] }).errors = errors;
  await page.goto(`/b/${s.board_id}`);
  await expect(page.getByTestId('connection-status')).toHaveText('Live', { timeout: 30_000 });
  await page.waitForFunction(() => (window as any).__mirroCanvas, null, { timeout: 30_000 });
  await page.evaluate(() => (window as any).__mirroCanvas.binding.loaded);
  return page;
}

export const pageErrors = (p: Page) => (p as Page & { errors: string[] }).errors;

// shapes on the canvas, as { id: type } with the "shape:" prefix removed
export const canvasShapes = (p: Page) =>
  p.evaluate(() => {
    const { editor } = (window as any).__mirroCanvas;
    const out: Record<string, { type: string; x: number; y: number; w: number; h: number }> = {};
    for (const s of editor.getCurrentPageShapes()) {
      const b = editor.getShapePageBounds(s);
      out[s.id.slice(6)] = { type: s.type, x: b.x, y: b.y, w: b.w, h: b.h };
    }
    return out;
  });

// a point of a shape on the screen, for real mouse input
export const screenPoint = (p: Page, id: string, fx = 0.5, fy = 0.5) =>
  p.evaluate(
    ({ id, fx, fy }) => {
      const { editor } = (window as any).__mirroCanvas;
      const b = editor.getShapePageBounds(`shape:${id}`);
      const pt = editor.pageToViewport({ x: b.x + b.w * fx, y: b.y + b.h * fy });
      const r = editor.getContainer().getBoundingClientRect();
      return { x: pt.x + r.left, y: pt.y + r.top };
    },
    { id, fx, fy },
  );

export async function drag(p: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  for (let i = 1; i <= 10; i++) await p.mouse.move(from.x + (dx * i) / 10, from.y + (dy * i) / 10);
  await p.mouse.up();
}
