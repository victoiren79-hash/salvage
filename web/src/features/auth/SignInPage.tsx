/**
 * Signing in as a vendor.
 *
 * The API needs a token for every stock read, so the app has to acquire one. There
 * are deliberately only two paths, and neither pretends to be more than it is:
 *
 * - **New vendor** -- `POST /vendors` with a stall name, which returns an id and a
 *   token exactly once. The token goes to `localStorage` via `session.ts`; the app
 *   never shows it to the vendor or asks them to copy it.
 * - **Paste a token** -- for a vendor on a second device, or a demo presenter
 *   handing the app to someone. It is checked against the API before it is saved,
 *   so a mistyped token fails here rather than as an empty stock page later.
 *
 * What this is not: there is no password, no email, no reset. A lost token means
 * registering again and losing access to the old vendor's batches, because there is
 * no recovery channel to prove the stall is yours. That limitation is in
 * `docs/deploy.md`; inventing an email flow that does not send mail would be worse.
 */

import { useEffect, useRef, useState } from "react";
import { ApiError, apiGet, apiPost } from "../../api/client";
import { readSession, saveSession, clearSession, type Session } from "../../api/session";

type VendorOut = { vendor_id: string; name: string; token: string };

export function SignInPage({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [name, setName] = useState("");
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    // A token may already be present from a previous visit; the shell handles that
    // case, so this screen only appears when there is none.
    const existing = readSession();
    if (existing) onSignedIn(existing);
  }, [onSignedIn]);

  async function register() {
    const cleaned = name.trim();
    if (!cleaned) {
      setError("Enter the name of your stall.");
      return;
    }
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const vendor = await apiPost<VendorOut>("/vendors", { name: cleaned });
      const session = { token: vendor.token, name: vendor.name };
      saveSession(session);
      onSignedIn(session);
    } catch (caught) {
      setError(describe(caught));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function usePasted() {
    const cleaned = pasted.trim();
    if (!cleaned) {
      setError("Paste the token you were given.");
      return;
    }
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    // Save, then verify: the token has to be in place for the check to use it. If
    // the check fails it is cleared again, so the app never sits holding a token
    // the server rejects.
    saveSession({ token: cleaned, name: "" });
    try {
      await apiGet("/batches");
      onSignedIn(readSession() ?? { token: cleaned, name: "" });
    } catch (caught) {
      clearSession();
      setError(
        caught instanceof ApiError && caught.status === 401
          ? "That token was not accepted. Check you copied all of it."
          : describe(caught),
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col px-4 py-8">
      <h1 className="text-2xl font-bold tracking-tight text-brand">Salvage</h1>
      <p className="mt-2 text-sm text-ink-muted">
        Your stock is private to your stall. Sign in to see it.
      </p>

      {error && (
        <p role="alert" className="mt-4 rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <section className="mt-6">
        <h2 className="text-base font-semibold">Start a new account</h2>
        <label className="mt-2 block text-sm" htmlFor="vendor-name">
          Stall name
        </label>
        <input
          id="vendor-name"
          className="mt-1 min-h-tap w-full rounded-lg border border-line px-3 text-base"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. Mukamana stall"
          autoComplete="organization"
        />
        <button
          type="button"
          onClick={register}
          disabled={busy}
          className="mt-3 min-h-tap w-full rounded-lg bg-brand px-4 text-base font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Working…" : "Create my account"}
        </button>
        <p className="mt-2 text-xs text-ink-muted">
          This browser keeps the key to your stock. Clearing site data signs you out.
        </p>
      </section>

      <div className="my-6 flex items-center gap-3 text-xs text-ink-muted">
        <span className="h-px flex-1 bg-line" />
        or
        <span className="h-px flex-1 bg-line" />
      </div>

      <section>
        <h2 className="text-base font-semibold">Use an existing token</h2>
        <label className="mt-2 block text-sm" htmlFor="vendor-token">
          Token
        </label>
        <input
          id="vendor-token"
          className="mt-1 min-h-tap w-full rounded-lg border border-line px-3 font-mono text-sm"
          value={pasted}
          onChange={(event) => setPasted(event.target.value)}
          placeholder="slv_…"
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="button"
          onClick={usePasted}
          disabled={busy}
          className="mt-3 min-h-tap w-full rounded-lg border border-brand px-4 text-base font-semibold text-brand disabled:opacity-50"
        >
          {busy ? "Checking…" : "Use this token"}
        </button>
      </section>
    </div>
  );
}

function describe(caught: unknown): string {
  if (caught instanceof ApiError) return caught.message;
  if (caught instanceof Error) return caught.message;
  return "Something went wrong. Try again.";
}
