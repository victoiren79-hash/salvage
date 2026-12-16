/**
 * The application shell.
 *
 * The old shell capped everything at `max-w-[480px]` behind a fixed bottom tab
 * bar, so the product only existed on a phone. This one adapts the *frame*, not
 * the content, and it does so with one masthead rather than two layouts: on a
 * phone the landmark is a bar at the bottom, on a desktop the same landmark sits
 * inline in the masthead. Its CSS moves; the document does not change.
 *
 * That matters beyond tidiness. A second copy of the navigation or of the account
 * control would give a screen reader two "Main" landmarks and two "Sign out"
 * buttons, and would give the tests two matches to disambiguate. There is exactly
 * one of each here.
 */

import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useLocation } from "react-router";
import { useServerWarmup, WarmupNotice } from "../lib/warmup";
import { SESSION_EXPIRED_EVENT } from "../api/client";
import { clearSession, readSession, type Session } from "../api/session";
import { SignInPage } from "../features/auth/SignInPage";
import { AccountDialog } from "../features/account/AccountDialog";
import { CurrencyProvider, useCurrencySettings } from "../lib/currency";
import { apiDelete, apiGet } from "../api/client";
import type { VendorProfile } from "../api/types";
import { useQuery } from "@tanstack/react-query";
import { Icon, type IconName } from "../design/Icon";

type Tab = {
  to: string;
  label: string;
  icon: IconName;
  /** Routes that keep this tab marked as the section the vendor is in. */
  owns?: (pathname: string) => boolean;
};

/** A batch's page belongs to Stock, so Stock stays marked while it is open. */
const inStock = (pathname: string) => pathname === "/stock" || pathname.startsWith("/batch/");

const TABS: Tab[] = [
  { to: "/scan", label: "Scan", icon: "scan" },
  { to: "/stock", label: "Stock", icon: "box", owns: inStock },
  { to: "/impact", label: "Impact", icon: "ledger" },
];

/**
 * The wordmark: a leaf-rule monogram beside the name. Type and geometry rather
 * than an illustration, so it stays legible at 18px and never needs a second
 * asset or a dark-mode variant.
 */
export function Wordmark() {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className="flex h-6 w-6 items-center justify-center rounded-xs bg-brand"
      >
        <svg
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="#FDFBF4"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 18c0-6.5 4-10.5 12-11-.8 7.4-4.8 11.4-12 11z" />
          <path d="M6 18 14 10" />
        </svg>
      </span>
      <span className="font-display text-[1.25rem] leading-none font-semibold tracking-[-0.018em] text-ink">
        Salvage
      </span>
    </span>
  );
}

export function TabShell() {
  const [session, setSession] = useState<Session | null>(() => readSession());
  /** Set when the server rejected the stored token, so the sign-in screen can say so. */
  const [expired, setExpired] = useState(false);
  const warmup = useServerWarmup();
  const queryClient = useQueryClient();
  const { pathname } = useLocation();
  /**
   * The vendor's currency settings, fetched once for the whole shell.
   *
   * It lives here rather than per screen so every figure on every route converts at
   * the same rate. It is fetched only when signed in; a signed-out shell has no
   * vendor to have a currency.
   */
  const currencySettings = useCurrencySettings(session !== null);
  /** The vendor's own account row: name, saved price, currency. */
  const profile = useQuery({
    queryKey: ["vendor", "profile"],
    queryFn: () => apiGet<VendorProfile>("/vendors/me"),
    enabled: session !== null,
    retry: 0,
  });
  const [accountOpen, setAccountOpen] = useState(false);

  /**
   * Sign out: revoke the session, drop the token, and drop the cached rows.
   *
   * Three things, and each was a defect on its own:
   *
   * - **Revoke.** The old sign-out only deleted the browser's copy, so a token taken
   *   from this device kept working forever. `DELETE /vendors/session` ends it.
   * - **Clear the token.** Done even if the request fails: the vendor asked to be
   *   signed out, and a network error must not leave them signed in on this device.
   * - **Clear the cache.** React Query keeps the last vendor's batches and ledger
   *   under keys that do not name the vendor, so signing out and starting a second
   *   stall on the same device could show the first stall's stock for a moment.
   */
  const signedOut = useCallback(() => {
    void apiDelete("/vendors/session").catch(() => {
      // The session may already be gone, or the server unreachable. Either way the
      // local copy goes; the token is useless once revoked, and the app is honest
      // that it has signed out.
    });
    clearSession();
    queryClient.clear();
    setSession(null);
  }, [queryClient]);

  /**
   * A token the server no longer accepts is a sign-out, not a stuck screen.
   *
   * Without this, a request that failed with 401 left the page on its loading
   * skeleton: the query had failed, but screens that gate a second query on the
   * first (`enabled: batchQuery.isSuccess`) see a *disabled* query, which React
   * Query reports as pending forever. The token is cleared and the sign-in screen
   * explains why, because "you are back at sign-in" with no reason is alarming.
   */
  useEffect(() => {
    function onExpired() {
      clearSession();
      queryClient.clear();
      setExpired(true);
      setSession(null);
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [queryClient]);

  if (session === null) {
    return (
      <SignInPage
        onSignedIn={(next) => {
          setExpired(false);
          setSession(next);
        }}
        expired={expired}
      />
    );
  }

  return (
    <CurrencyProvider settings={currencySettings.data}>
    <div className="relative z-10 flex min-h-dvh flex-col">
      {/*
        The masthead. On a phone it is a bar holding the wordmark and the account,
        and the navigation is docked to the bottom edge with `position: fixed` —
        which takes it out of this header's flow without needing a second copy of
        it. From `lg` up the navigation returns to static flow and joins this same
        row, so a desktop reads as one header: brand, sections, account.

        **Why the translucent blur starts at `lg`.** A `backdrop-filter` (or
        `filter`, or `transform`) on an ancestor makes that ancestor the containing
        block for `position: fixed` descendants. With `backdrop-blur-sm` on the
        header at every width, the phone's bottom tab bar was laid out against the
        64px masthead instead of the viewport: it sat over the wordmark and the
        account buttons, and a tap on "Sign out" landed on the "Impact" tab. On a
        phone the header is therefore opaque and unfiltered, which is exactly what
        keeps the fixed bar fixed. Desktop keeps the frosted look, where the bar is
        static and cannot be affected.
      */}
      <header className="sticky top-0 z-30 border-b border-rule bg-paper lg:bg-paper/95 lg:backdrop-blur-sm">
        <div className="mx-auto flex w-full max-w-[68rem] items-center gap-4 px-4 py-2.5 sm:px-6 lg:gap-7 lg:px-8 lg:py-0">
          <Link
            to="/scan"
            className="inline-flex min-h-11 shrink-0 items-center rounded-xs lg:py-3.5"
            aria-label="Salvage, go to Scan"
          >
            <Wordmark />
          </Link>

          <div className="min-w-0 flex-1" />

          <nav
            aria-label="Main"
            className="fixed inset-x-0 bottom-0 z-40 border-t border-rule bg-paper/97 backdrop-blur-sm lg:static lg:inset-auto lg:z-auto lg:self-stretch lg:border-t-0 lg:bg-transparent lg:backdrop-blur-none"
            style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
          >
            <div className="mx-auto flex w-full max-w-[46rem] lg:h-full lg:max-w-none lg:items-stretch lg:gap-1">
              {TABS.map((tab) => {
                const current = tab.owns ? tab.owns(pathname) : pathname === tab.to;
                return (
                  <Link
                    key={tab.to}
                    to={tab.to}
                    aria-current={current ? "page" : undefined}
                    className={`relative flex min-h-[3.25rem] flex-1 flex-col items-center justify-center gap-0.5 py-1.5 transition-colors lg:min-h-0 lg:flex-none lg:flex-row lg:items-center lg:justify-start lg:gap-2 lg:border-b-2 lg:px-1.5 lg:text-[0.8125rem] lg:font-medium ${
                      current
                        ? "text-brand lg:border-brand lg:text-brand"
                        : "text-ink-3 hover:text-ink lg:border-transparent lg:text-ink-2 lg:hover:border-rule-strong lg:hover:text-ink"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`absolute inset-x-3 top-0 h-[2px] rounded-full transition-opacity lg:hidden ${
                        current ? "bg-brand opacity-100" : "opacity-0"
                      }`}
                    />
                    <Icon name={tab.icon} size={21} className="lg:h-[16px] lg:w-[16px]" />
                    <span
                      className={`text-[0.6875rem] tracking-[0.02em] lg:text-[0.8125rem] ${
                        current ? "font-semibold" : "font-medium"
                      }`}
                    >
                      {tab.label}
                    </span>
                  </Link>
                );
              })}
            </div>
          </nav>

          <div className="flex min-w-0 shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              className="inline-flex min-h-11 min-w-11 max-w-[9rem] items-center justify-center gap-1.5 rounded-xs px-1 text-[0.75rem] font-medium text-ink-2 transition-colors hover:text-ink sm:max-w-[14rem] sm:justify-start"
              aria-label="Stall settings"
            >
              <Icon name="sliders" size={15} className="shrink-0" />
              <span className="hidden truncate sm:block">{profile.data?.name ?? session.name}</span>
              <span className="sr-only sm:hidden">Settings</span>
            </button>
            <button
              type="button"
              onClick={signedOut}
              className="inline-flex min-h-11 shrink-0 items-center rounded-xs border border-rule px-2.5 text-[0.75rem] font-medium text-ink-2 transition-colors hover:border-rule-strong hover:text-ink"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      {/* ── page ──────────────────────────────────────────────────────────────── */}
      <AccountDialog
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        profile={profile.data}
        settings={currencySettings.data}
      />

      <main
        id="main"
        className="flex-1 px-4 pt-5 pb-[calc(4.5rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-10 lg:pt-8 lg:pb-16 xl:px-16"
      >
        {/*
          The content column is generous on a desktop — 62rem — and each screen
          narrows that for its own prose. Putting a single 44rem limit here meant a
          1280px window showed a 704px column with dead space either side, and left
          the recommendation screen's two-column layout cramped into half a page.
        */}
        <div className="mx-auto w-full max-w-[62rem]">
          <WarmupNotice state={warmup} />
          <Outlet />
        </div>
      </main>
    </div>
    </CurrencyProvider>
  );
}
