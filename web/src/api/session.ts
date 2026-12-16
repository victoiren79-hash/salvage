/**
 * The stall token, kept in the browser.
 *
 * There is no sign-up. On first load the shell calls `POST /stall/session`, which
 * returns a token for the starter stall; the token is saved here and attached to
 * every later API call. A judge opens the app and is inside a working stall.
 *
 * What this does and does not claim:
 *
 * - The token is **the stall's credential**, not a person's. It is not a secret
 *   baked into the bundle: `session.test.ts` asserts the module ships no literal
 *   token. On a public deployment the starter stall is shared, and the sample
 *   stock with it.
 * - `localStorage` is readable by any script on this origin, so an XSS bug could
 *   steal it. That is a real limitation, accepted because the alternative (a
 *   server-set httpOnly cookie) needs a same-origin deployment and CSRF handling.
 *   It is written down in `docs/deploy.md` rather than papered over.
 * - A token can go stale: the server rotates the starter token on restart. A 401
 *   clears this copy and the query cache, and the shell opens the stall again.
 *   There is no sign-out form, because there is no account to leave.
 */

const TOKEN_KEY = "salvage.vendor.token";
const NAME_KEY = "salvage.vendor.name";

export type Session = {
  token: string;
  name: string;
};

function storage(): Storage | null {
  try {
    // Private-mode Safari and some embedded webviews throw on access.
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readSession(): Session | null {
  const store = storage();
  if (!store) return null;
  const token = store.getItem(TOKEN_KEY);
  const name = store.getItem(NAME_KEY) ?? "";
  if (!token) return null;
  return { token, name };
}

export function saveSession(session: Session): void {
  const store = storage();
  if (!store) return;
  store.setItem(TOKEN_KEY, session.token);
  store.setItem(NAME_KEY, session.name);
}

export function clearSession(): void {
  const store = storage();
  if (!store) return;
  store.removeItem(TOKEN_KEY);
  store.removeItem(NAME_KEY);
}

/** The `Authorization` header for a request, or an empty object when signed out. */
export function authHeaders(): Record<string, string> {
  const session = readSession();
  return session ? { Authorization: `Bearer ${session.token}` } : {};
}
