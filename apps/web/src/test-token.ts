import type { User } from './auth';
import { TEST_TOKEN_KEY } from './api';

// /b/<board id>#token=<token> opens a board as one of the accounts of POST /api/eval/session (decision 12).
// Those accounts exist only when the test hooks are on. The token is kept for this tab only, so it never
// replaces a real login, and tokens of real accounts are ignored: such a link could log a visitor in as
// somebody else without them noticing.
// the answer of that check, so the page does not ask the same question again
export let testUser: User | null = null;

export async function takeTestToken() {
  const token = /^\/b\/[^/]+\/?$/.test(location.pathname) && /^#token=([\w.-]+)$/.exec(location.hash)?.[1];
  if (!token) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const res = await fetch('/api/me', { headers: { authorization: `Bearer ${token}` } });
    const user = res.ok ? ((await res.json()).user as User | undefined) : undefined;
    if (typeof user?.email !== 'string' || !user.email.endsWith('@eval.invalid')) return;
    sessionStorage.setItem(TEST_TOKEN_KEY, token);
    testUser = user;
  } catch {
    /* the page then asks for a login as usual */
  }
}
