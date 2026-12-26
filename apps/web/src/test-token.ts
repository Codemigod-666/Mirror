import { TEST_TOKEN_KEY } from './api';

// /b/<board id>#token=<token> opens a board as one of the accounts of POST /api/eval/session (decision 12).
// Those accounts exist only when the test hooks are on. The token is kept for this tab only, so it never
// replaces a real login, and tokens of real accounts are ignored: such a link could log a visitor in as
// somebody else without them noticing.
export async function takeTestToken() {
  const token = /^\/b\/[^/]+\/?$/.test(location.pathname) && /^#token=([\w.-]+)$/.exec(location.hash)?.[1];
  if (!token) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const res = await fetch('/api/me', { headers: { authorization: `Bearer ${token}` } });
    const email = res.ok ? (await res.json()).user?.email : '';
    if (typeof email === 'string' && email.endsWith('@eval.invalid')) sessionStorage.setItem(TEST_TOKEN_KEY, token);
  } catch {
    /* the page then asks for a login as usual */
  }
}
