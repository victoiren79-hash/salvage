/**
 * The vendor's own token, kept in the browser.
 *
 * The audit found the frontend had no identity concept at all: it called the API
 * with no credential, which only worked because the API had no auth either. Now
 * every read of a vendor's stock needs a bearer token.
 *
 * What this does and does not claim:
 *
 * - The token is the **vendor's own** credential, obtained once from
 *   `POST /vendors` and stored under this browser's `localStorage`. It is not a
 *   secret baked into the bundle: there is no key in this file, and
 *   `session.test.ts` asserts the module ships no literal token.
 * - `localStorage` is readable by any script on this origin, so an XSS bug could
 *   steal it. That is a real limitation, accepted because the alternative (a
 *   server-set httpOnly cookie) needs a same-origin deployment and CSRF handling.
 *   It is written down in `docs/deploy.md` rather than papered over.
 * - Signing out deletes the token here **and** revokes it on the server
 *   (`DELETE /vendors/session`), so a copy of the token taken from this browser
 *   stops working. This file only clears the local copy; the caller performs the
 *   revocation, because that is a network call.
 *
 * The vendor never sees this token. They sign in with their stall name and password,
 * which are the things a person can remember and retype.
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
