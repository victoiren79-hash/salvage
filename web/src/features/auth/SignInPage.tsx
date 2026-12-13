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
 * Both paths are on the screen at once, in that order, separated by a rule. The
 * old screen did the same and it was right: a vendor arriving with a token in hand
 * should not have to guess which of two headings is theirs. The rule the eye
 * follows is "start here, or continue here".
 *
 * What this is not: there is no password, no email, no reset. A lost token means
 * registering again and losing access to the old vendor's batches, because there is
 * no recovery channel to prove the stall is yours. That limitation is in
 * `docs/deploy.md`; inventing an email flow that does not send mail would be worse.
 *
 * The old screen's error banner used `danger`, a colour token that did not exist,
 * so a failed sign-in rendered with no colour, no icon and no border. It is now a
 * real banner with the brick tokens and a glyph.
 */

import { useEffect, useRef, useState } from "react";
import { ApiError, apiGet, apiPost } from "../../api/client";
import { readSession, saveSession, clearSession, type Session } from "../../api/session";
import { Icon } from "../../design/Icon";
import { Button } from "../../design/Button";
import { Field, Input } from "../../design/Field";

type VendorOut = { vendor_id: string; name: string; token: string };

export function SignInPage({
  onSignedIn,
  expired = false,
}: {
  onSignedIn: (session: Session) => void;
  /**
   * True when the shell arrived here because the server rejected the stored token.
   * The reason is shown, because being dropped back at sign-in with no explanation
   * reads as the app having lost the stall.
   */
  expired?: boolean;
}) {
  const [name, setName] = useState("");
  const [pasted, setPasted] = useState("");
  /** Which form raised the error, so it appears beside the control that failed. */
  const [error, setError] = useState<{ where: "new" | "existing"; text: string } | null>(null);
  const [busy, setBusy] = useState<"register" | "verify" | null>(null);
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
      setError({ where: "new", text: "Enter the name of your stall." });
      return;
    }
    if (submitting.current) return;
    submitting.current = true;
    setBusy("register");
    setError(null);
    try {
      const vendor = await apiPost<VendorOut>("/vendors", { name: cleaned });
      const session = { token: vendor.token, name: vendor.name };
      saveSession(session);
      onSignedIn(session);
    } catch (caught) {
      setError({ where: "new", text: describe(caught) });
    } finally {
      submitting.current = false;
      setBusy(null);
    }
  }

  async function usePasted() {
    const cleaned = pasted.trim();
    if (!cleaned) {
      setError({ where: "existing", text: "Paste the token you were given." });
      return;
    }
    if (submitting.current) return;
    submitting.current = true;
    setBusy("verify");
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
      setError({
        where: "existing",
        text:
          caught instanceof ApiError && caught.status === 401
            ? "That token was not accepted. Check you copied all of it."
            : describe(caught),
      });
    } finally {
      submitting.current = false;
      setBusy(null);
    }
  }

  return (
    <div className="relative z-10 min-h-dvh">
      <div className="mx-auto grid min-h-dvh w-full max-w-[68rem] lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
        {/* ── the statement ─────────────────────────────────────────────────── */}
        <section className="flex flex-col justify-between border-b border-rule px-5 pt-8 pb-8 sm:px-8 lg:border-r lg:border-b-0 lg:px-12 lg:py-14">
          <div>
            <p className="eyebrow text-ink-3">A stall ledger for perishable stock</p>

            <h1 className="mt-5 font-display text-[2.5rem] leading-[0.98] -tracking-[0.03em] font-semibold text-ink sm:text-[3.25rem] lg:mt-8 lg:text-[3.75rem]">
              Salvage
            </h1>

            <p className="mt-4 max-w-[34ch] font-display text-[1.0625rem] leading-[1.45] text-ink-2 sm:text-[1.1875rem] lg:mt-6 lg:text-[1.3125rem]">
              Photograph a batch, confirm what it is really like, and see the most
              profitable move before it loses its value.
            </p>

            {/* Three steps, numbered like a procedure. Rules, not boxes. */}
            <ol className="mt-8 flex max-w-[32rem] flex-col lg:mt-12">
              {[
                {
                  n: "01",
                  head: "Photograph the batch",
                  body: "One photo. The app gives a visual estimate of how fresh it is.",
                },
                {
                  n: "02",
                  head: "Confirm the condition",
                  body: "You look at the produce and choose. The estimate advises; it never decides.",
                },
                {
                  n: "03",
                  head: "Take the best-priced move",
                  body: "Full price, a discount, the processor, or compost — with what waiting costs.",
                },
              ].map((step) => (
                <li key={step.n} className="flex gap-4 border-t border-rule py-3.5 lg:py-4">
                  <span className="figure w-7 shrink-0 pt-px text-[0.875rem] text-ink-3">{step.n}</span>
                  <span className="min-w-0">
                    <span className="block text-[0.875rem] font-semibold text-ink">{step.head}</span>
                    <span className="mt-0.5 block text-[0.8125rem] leading-relaxed text-ink-2">
                      {step.body}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </div>

          <p className="mt-8 hidden max-w-[38ch] font-display text-[0.8125rem] leading-relaxed text-ink-3 italic lg:block">
            Prices and buyers are example data. Every aggregate saving is a seeded
            simulation, labelled as such. The photo check is a visual estimate, not a
            food-safety assessment.
          </p>
        </section>

        {/* ── the form ──────────────────────────────────────────────────────── */}
        <section
          aria-labelledby="signin-heading"
          className="flex flex-col justify-center px-5 py-8 sm:px-8 lg:px-10 lg:py-14"
        >
          <h2
            id="signin-heading"
            className="font-display text-[1.5rem] leading-tight -tracking-[0.015em] font-semibold text-ink"
          >
            Sign in to your stall
          </h2>
          <p className="mt-1.5 max-w-[38ch] text-[0.875rem] leading-relaxed text-ink-2">
            Your stock is private to your stall. This browser keeps the key to it.
          </p>

          {expired ? (
            <div
              role="status"
              className="mt-4 flex items-start gap-2 rounded-xs border border-amber/50 bg-amber-tint px-3 py-2.5"
            >
              <Icon name="clock" size={16} className="mt-[1px] text-amber-ink" />
              <p className="text-[0.8125rem] leading-relaxed text-ink">
                <span className="font-semibold">That key is no longer accepted.</span> The
                server did not recognise it — the stall may have been reset, or the key
                may be from a different deployment. Sign in again to continue.
              </p>
            </div>
          ) : null}

          {/* ── start a stall ─────────────────────────────────────────────── */}
          <form
            className="mt-6 flex flex-col gap-4 border-t-2 border-brand pt-5"
            onSubmit={(event) => {
              event.preventDefault();
              void register();
            }}
          >
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-[0.9375rem] font-semibold text-ink">Start a new stall</h3>
              <span className="eyebrow text-ink-3">First time</span>
            </div>

            <Field
              label="Stall name"
              htmlFor="vendor-name"
              hint="How your stall is named in the app."
              error={
                error?.where === "new" ? (
                  error.text
                ) : undefined
              }
            >
              <Input
                id="vendor-name"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (error?.where === "new") setError(null);
                }}
                placeholder="e.g. Mukamana stall"
                autoComplete="organization"
                enterKeyHint="go"
                invalid={error?.where === "new" && error.text.startsWith("Enter the name")}
              />
            </Field>

            <Button
              variant="primary"
              size="lg"
              full
              type="submit"
              loading={busy === "register"}
              iconAfter="arrow-right"
            >
              {busy === "register" ? "Creating your stall…" : "Create my account"}
            </Button>

            <p className="flex items-start gap-1.5 text-[0.75rem] leading-relaxed text-ink-3">
              <Icon name="info" size={14} className="mt-[2px] shrink-0" />
              <span>
                Creating a stall makes a key in this browser and no password. Clearing
                this site's data signs you out, and there is no way to recover the key.
              </span>
            </p>
          </form>

          {/* ── continue with a token ─────────────────────────────────────── */}
          <form
            className="mt-7 flex flex-col gap-4 border-t border-rule pt-6"
            onSubmit={(event) => {
              event.preventDefault();
              void usePasted();
            }}
          >
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-[0.9375rem] font-semibold text-ink">Use an existing token</h3>
              <span className="eyebrow text-ink-3">Already have one</span>
            </div>

            <Field
              label="Token"
              htmlFor="vendor-token"
              hint="The key from the device where the stall was created."
              error={
                error?.where === "existing" ? (
                  error.text
                ) : undefined
              }
            >
              <Input
                id="vendor-token"
                value={pasted}
                onChange={(event) => {
                  setPasted(event.target.value);
                  if (error?.where === "existing") setError(null);
                }}
                placeholder="slv_…"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                enterKeyHint="go"
                className="font-mono text-[0.8125rem] tracking-[0.01em]"
                invalid={error?.where === "existing"}
              />
            </Field>

            <Button
              variant="secondary"
              size="lg"
              full
              type="submit"
              loading={busy === "verify"}
            >
              {busy === "verify" ? "Checking the token…" : "Use this token"}
            </Button>
          </form>

          <p className="mt-8 border-t border-rule pt-4 font-display text-[0.8125rem] leading-relaxed text-ink-3 italic lg:hidden">
            Prices and buyers are example data. Every aggregate saving is a seeded
            simulation, labelled as such.
          </p>
        </section>
      </div>
    </div>
  );
}

function describe(caught: unknown): string {
  if (caught instanceof ApiError) return caught.message;
  if (caught instanceof Error) return caught.message;
  return "Something went wrong. Try again.";
}
