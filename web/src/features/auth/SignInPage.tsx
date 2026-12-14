/**
 * Creating a stall, and signing back in to one.
 *
 * The screen this replaces exposed a **"use an existing token"** box under the sign-up
 * form. It was a developer escape hatch in a vendor's face: a `slv_…` string a vendor
 * has no way to understand, offered as an alternative to creating an account, with no
 * explanation of where one comes from. And there was no sign-in at all -- the token
 * box was the only way back, so a vendor who cleared their browser lost the stall.
 *
 * The replacement is the flow the product promises:
 *
 * - **Create a stall** -- a name, a password, and you are in.
 * - **Sign in** -- the same two things, from any device.
 * - **Sign out** -- in the masthead, and it revokes the session server-side.
 *
 * The password has no reset (there is no email channel to prove the stall is yours),
 * and the screen says so where the password is chosen rather than after it is lost.
 *
 * Two modes in one panel, switched by a tab-like pair of buttons, because a vendor
 * arriving with an account should not have to hunt for a second form. The heading and
 * the button change with the mode; the fields are the same two.
 */

import { useEffect, useRef, useState } from "react";
import { ApiError, apiPost } from "../../api/client";
import { readSession, saveSession, type Session } from "../../api/session";
import { Icon } from "../../design/Icon";
import { Button } from "../../design/Button";
import { Field, Input } from "../../design/Field";

type VendorSession = { vendor_id: string; name: string; token: string };
type Mode = "create" | "sign-in";

const MIN_PASSWORD = 8;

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
  const [mode, setMode] = useState<Mode>("create");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    // A token may already be present from a previous visit; the shell handles that
    // case, so this screen only appears when there is none.
    const existing = readSession();
    if (existing) onSignedIn(existing);
  }, [onSignedIn]);

  async function submit() {
    if (submitting.current) return;
    const cleanedName = name.trim();
    if (!cleanedName) {
      setError("Enter the name of your stall.");
      return;
    }
    if (password.length < MIN_PASSWORD) {
      setError(mode === "create" ? `Use a password of at least ${MIN_PASSWORD} characters.` : "Enter your password.");
      return;
    }

    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const path = mode === "create" ? "/vendors" : "/vendors/session";
      const vendor = await apiPost<VendorSession>(path, { name: cleanedName, password });
      const session = { token: vendor.token, name: vendor.name };
      saveSession(session);
      onSignedIn(session);
    } catch (caught) {
      setError(describe(caught, mode));
    } finally {
      submitting.current = false;
      setBusy(false);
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
            {mode === "create" ? "Start your stall" : "Sign in to your stall"}
          </h2>
          <p className="mt-1.5 max-w-[38ch] text-[0.875rem] leading-relaxed text-ink-2">
            Your stock is private to your stall.
          </p>

          {expired ? (
            <div
              role="status"
              className="mt-4 flex items-start gap-2 rounded-xs border border-amber/50 bg-amber-tint px-3 py-2.5"
            >
              <Icon name="clock" size={16} className="mt-[1px] text-amber-ink" />
              <p className="text-[0.8125rem] leading-relaxed text-ink">
                <span className="font-semibold">You were signed out.</span> Sign in again with
                your stall name and password to continue.
              </p>
            </div>
          ) : null}

          {/* Mode switch. Two real buttons with `aria-pressed`, not links that look like tabs. */}
          <div
            role="group"
            aria-label="Create a stall or sign in"
            className="mt-6 flex divide-x divide-rule rounded-sm border border-rule"
          >
            {(
              [
                { value: "create", label: "Create a stall" },
                { value: "sign-in", label: "Sign in" },
              ] as { value: Mode; label: string }[]
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={mode === option.value}
                /*
                  The submit button is also "Sign in", and two controls with one name
                  is an ambiguity for anyone navigating by role. The mode buttons are
                  named for what they switch the form to, which is what they do.
                */
                aria-label={option.value === "create" ? "Switch to creating a stall" : "Switch to signing in"}
                onClick={() => {
                  setMode(option.value);
                  setError(null);
                }}
                className={`flex min-h-11 flex-1 items-center justify-center px-3 text-[0.8125rem] font-medium transition-colors first:rounded-l-sm last:rounded-r-sm ${
                  mode === option.value
                    ? "bg-brand-tint text-brand"
                    : "bg-surface text-ink-2 hover:bg-sunk/60"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <form
            className="mt-5 flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <Field
              label="Stall name"
              htmlFor="vendor-name"
              hint={
                mode === "create"
                  ? "How your stall is named in the app, and what you sign in with."
                  : undefined
              }
            >
              <Input
                id="vendor-name"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError(null);
                }}
                placeholder="e.g. Mukamana stall"
                autoComplete="username"
                enterKeyHint="next"
              />
            </Field>

            <Field
              label="Password"
              htmlFor="vendor-password"
              hint={
                mode === "create"
                  ? `At least ${MIN_PASSWORD} characters.`
                  : "The password you chose when you started the stall."
              }
              error={error ?? undefined}
            >
              <Input
                id="vendor-password"
                type="password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError(null);
                }}
                autoComplete={mode === "create" ? "new-password" : "current-password"}
                enterKeyHint="go"
                invalid={error !== null}
              />
            </Field>

            <Button
              variant="primary"
              size="lg"
              full
              type="submit"
              loading={busy}
              iconAfter="arrow-right"
            >
              {busy
                ? mode === "create"
                  ? "Creating your stall…"
                  : "Signing in…"
                : mode === "create"
                  ? "Create my account"
                  : "Sign in"}
            </Button>

            <p className="flex items-start gap-1.5 text-[0.75rem] leading-relaxed text-ink-3">
              <Icon name="info" size={14} className="mt-[2px] shrink-0" />
              <span>
                {mode === "create"
                  ? "There is no password reset yet, because there is no way to prove a stall is yours without an email address. Keep your password somewhere safe."
                  : "There is no password reset yet. If you cannot sign in, start a new stall — your old records stay on your old stall."}
              </span>
            </p>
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

/** A failure, in the vendor's words, by what they were trying to do. */
function describe(caught: unknown, mode: Mode): string {
  if (caught instanceof ApiError) {
    if (caught.code === "invalid_credentials") {
      return "That stall name and password do not match. Check both and try again.";
    }
    if (caught.code === "ambiguous_stall_name") {
      return "More than one stall uses that name. Ask whoever set up your stall which one is yours.";
    }
    if (caught.code === "rate_limited") return caught.message;
    return caught.message;
  }
  if (caught instanceof Error) return caught.message;
  return mode === "create" ? "Could not create the stall. Try again." : "Could not sign in. Try again.";
}
