/**
 * The application shell.
 *
 * There is no sign-up. A visitor has about ten seconds before deciding whether
 * the app is worth their time, so the first request this shell makes is the one
 * that puts them inside a working stall. `POST /stall/session` returns the
 * server's own stall token; the shell stores it and renders the app. The account
 * API still exists for a deployment that wants it, but it is not the front door.
 *
 * Two frames, chosen structurally rather than by CSS: a phone gets a top bar and
 * a bottom tab bar; a desktop gets a left rail. Only one navigation landmark is
 * in the document at a time, so a screen reader never meets two "Main" regions.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useLocation } from "react-router";
import { useServerWarmup, WarmupNotice } from "../lib/warmup";
import { SESSION_EXPIRED_EVENT, apiPost } from "../api/client";
import { clearSession, readSession, saveSession, type Session } from "../api/session";
import { AccountDialog } from "../features/account/AccountDialog";
import { CurrencyProvider, useCurrencySettings } from "../lib/currency";
import { apiGet } from "../api/client";
import type { VendorProfile } from "../api/types";
import { useQuery } from "@tanstack/react-query";
import { Icon, type IconName } from "../design/Icon";
import { Button } from "../design/Button";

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

type StallSession = { vendor_id: string; name: string; token: string };

/** Match the rail breakpoint in JS so the document contains one navigation. */
function useIsDesktop() {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.("(min-width: 1024px)");
    if (!query) return;
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return desktop;
}

/**
 * The wordmark: a leaf in a green square, then the name. Type and geometry, so
 * it stays legible at 16px and needs no second asset.
 */
export function Wordmark() {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-brand shadow-[0_4px_12px_-4px_rgba(15,107,60,0.55)]"
      >
        <svg
          viewBox="0 0 24 24"
          width="19"
          height="19"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 18c0-6.5 4-10.5 12-11-.8 7.4-4.8 11.4-12 11z" />
          <path d="M6 18 14 10" />
        </svg>
      </span>
      <span className="font-display text-[1.1875rem] leading-none font-bold tracking-[-0.02em] text-ink">
        Salvage
      </span>
    </span>
  );
}

function RailLink({ tab, current }: { tab: Tab; current: boolean }) {
  return (
    <Link
      to={tab.to}
      aria-current={current ? "page" : undefined}
      className={`flex min-h-11 items-center gap-3 rounded-[12px] px-3 text-[0.9375rem] font-semibold transition-colors ${
        current ? "bg-brand-tint text-brand" : "text-ink-2 hover:bg-sunk hover:text-ink"
      }`}
    >
      <Icon name={tab.icon} size={20} />
      {tab.label}
    </Link>
  );
}

function TabLink({ tab, current }: { tab: Tab; current: boolean }) {
  return (
    <Link
      to={tab.to}
      aria-current={current ? "page" : undefined}
      className={`flex min-h-[3.5rem] flex-1 flex-col items-center justify-center gap-1 rounded-[14px] px-2 py-1.5 text-[0.6875rem] font-semibold transition-colors ${
        current ? "bg-brand-tint text-brand" : "text-ink-3 hover:text-ink"
      }`}
    >
      <Icon name={tab.icon} size={22} />
      {tab.label}
    </Link>
  );
}

export function TabShell() {
  const [session, setSession] = useState<Session | null>(() => readSession());
  const [bootError, setBootError] = useState(false);
  const booting = useRef(false);
  const desktop = useIsDesktop();
  const warmup = useServerWarmup();
  const queryClient = useQueryClient();
  const { pathname } = useLocation();
  const currencySettings = useCurrencySettings(session !== null);
  const profile = useQuery({
    queryKey: ["vendor", "profile"],
    queryFn: () => apiGet<VendorProfile>("/vendors/me"),
    enabled: session !== null,
    retry: 0,
  });
  const [accountOpen, setAccountOpen] = useState(false);

  /**
   * Enter the stall. No form, no token to paste: the server mints a token for the
   * stall it already owns and the app keeps it. A server restart rotates that
   * token, so a 401 also comes back here rather than showing a sign-in screen.
   */
  const enterStall = useCallback(async () => {
    if (booting.current) return;
    booting.current = true;
    setBootError(false);
    try {
      const stall = await apiPost<StallSession>("/stall/session");
      const next = { token: stall.token, name: stall.name };
      saveSession(next);
      setSession(next);
    } catch {
      setBootError(true);
    } finally {
      booting.current = false;
    }
  }, []);

  useEffect(() => {
    if (session === null) void enterStall();
  }, [session, enterStall]);

  /** A stale token is not a wall: drop it and walk back into the stall. */
  useEffect(() => {
    function onExpired() {
      clearSession();
      queryClient.clear();
      setSession(null);
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [queryClient]);

  if (session === null) {
    return (
      <div className="relative z-10 flex min-h-dvh flex-col items-center justify-center gap-6 px-6">
        <Wordmark />
        {bootError ? (
          <div role="alert" className="flex max-w-sm flex-col items-center gap-3 text-center">
            <p className="text-[0.9375rem] leading-relaxed text-ink-2">
              Could not open the stall. The server may still be waking up.
            </p>
            <Button variant="primary" size="lg" onClick={() => void enterStall()} icon="refresh">
              Try again
            </Button>
          </div>
        ) : (
          <p role="status" className="flex items-center gap-2 text-[0.875rem] text-ink-3">
            <span className="h-2 w-2 animate-pulse rounded-full bg-brand" aria-hidden="true" />
            Opening your stall…
          </p>
        )}
      </div>
    );
  }

  const current = (tab: Tab) => (tab.owns ? tab.owns(pathname) : pathname === tab.to);
  const settings = (
    <AccountDialog
      open={accountOpen}
      onClose={() => setAccountOpen(false)}
      profile={profile.data}
      settings={currencySettings.data}
    />
  );
  const page = (
    <main
      id="main"
      className={`flex-1 px-4 pt-5 sm:px-6 lg:px-10 lg:pt-8 xl:px-14 ${
        desktop ? "pb-12" : "pb-[calc(5.5rem+env(safe-area-inset-bottom))]"
      }`}
    >
      <div className="mx-auto w-full max-w-[64rem]">
        <WarmupNotice state={warmup} />
        <Outlet />
      </div>
    </main>
  );

  return (
    <CurrencyProvider settings={currencySettings.data}>
      {settings}
      {desktop ? (
        <div className="relative z-10 flex min-h-dvh">
          <aside className="sticky top-0 flex h-dvh w-64 shrink-0 flex-col border-r border-rule bg-surface px-4 py-6">
            <Link to="/scan" className="flex min-h-11 items-center rounded-[12px]" aria-label="Salvage, go to Scan">
              <Wordmark />
            </Link>

            <div className="mt-6 flex items-center gap-2 rounded-[14px] bg-brand-tint px-3 py-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-[0.75rem] font-bold text-white">
                M
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[0.8125rem] font-semibold text-ink">Your stall</span>
                <span className="block text-[0.6875rem] text-ink-3">Starter stock included</span>
              </span>
            </div>

            <nav aria-label="Main" className="mt-6 flex flex-col gap-1">
              {TABS.map((tab) => (
                <RailLink key={tab.to} tab={tab} current={current(tab)} />
              ))}
            </nav>

            <div className="mt-auto flex flex-col gap-2 border-t border-rule pt-4">
              <button
                type="button"
                onClick={() => setAccountOpen(true)}
                className="flex min-h-11 items-center gap-3 rounded-[12px] px-3 text-[0.9375rem] font-medium text-ink-2 transition-colors hover:bg-sunk hover:text-ink"
              >
                <Icon name="sliders" size={19} />
                Settings
              </button>
              <p className="px-3 text-[0.6875rem] leading-relaxed text-ink-3">
                Local model · decision engine
              </p>
            </div>
          </aside>
          <div className="flex min-w-0 flex-1 flex-col">{page}</div>
        </div>
      ) : (
        <div className="relative z-10 flex min-h-dvh flex-col">
          <header className="sticky top-0 z-30 border-b border-rule bg-surface">
            <div className="flex items-center gap-3 px-4 py-2.5">
              <Link to="/scan" className="inline-flex min-h-11 items-center rounded-[12px]" aria-label="Salvage, go to Scan">
                <Wordmark />
              </Link>
              <div className="flex-1" />
              <button
                type="button"
                onClick={() => setAccountOpen(true)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-sunk hover:text-ink"
                aria-label="Stall settings"
              >
                <Icon name="sliders" size={20} />
              </button>
            </div>
          </header>

          {page}

          <nav
            aria-label="Main"
            className="fixed inset-x-0 bottom-0 z-40 border-t border-rule bg-surface px-3 pb-[env(safe-area-inset-bottom)] pt-1.5"
          >
            <div className="mx-auto flex w-full max-w-md items-stretch gap-1">
              {TABS.map((tab) => (
                <TabLink key={tab.to} tab={tab} current={current(tab)} />
              ))}
            </div>
          </nav>
        </div>
      )}
    </CurrencyProvider>
  );
}
