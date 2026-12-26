const TOKEN_KEY = 'mirro_token';

// a test account of this tab only (test-token.ts); it comes before the normal login
export const TEST_TOKEN_KEY = 'mirro_test_token';

export const getToken = () => sessionStorage.getItem(TEST_TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => {
  const test = sessionStorage.getItem(TEST_TOKEN_KEY);
  sessionStorage.removeItem(TEST_TOKEN_KEY);
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else if (!test) localStorage.removeItem(TOKEN_KEY);
};

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.');
  }
  const text = await res.text();
  const data = text ? safeJson(text) : null;
  if (!res.ok) {
    // a bad token on a protected call means the session ended; login and signup report their own 401
    if (res.status === 401 && token) onUnauthorized();
    throw new ApiError(res.status, friendly(res.status, data?.error));
  }
  return data as T;
}

const safeJson = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

function friendly(status: number, message?: string) {
  if (message) return message[0].toUpperCase() + message.slice(1);
  if (status === 403) return 'You are not allowed to do that.';
  if (status === 404) return 'Not found.';
  return 'Something went wrong. Please try again.';
}

export type Role = 'owner' | 'editor' | 'commenter' | 'viewer';
export type Workspace = { id: string; name: string; role: Role };
export type BoardItem = { id: string; title: string; role: Role };
export type SharedBoard = BoardItem & { workspaceName: string };
export type Member = { userId: string; email: string; name: string; role: Role };
export const ROLES: Role[] = ['owner', 'editor', 'commenter', 'viewer'];
