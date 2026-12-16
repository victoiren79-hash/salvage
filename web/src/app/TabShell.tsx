/**
 * The application shell.
 *
 * There is no sign-up. The first request opens the starter stall, so a visitor
 * lands on a working screen with sample stock and can take the whole loop in two
 * taps.
 *
 * Two frames, chosen structurally rather than by CSS: a phone gets a quiet top
 * bar and a bottom tab bar; a desktop gets one top navigation. Only one
 * navigation landmark exists at a time, so a screen reader never meets two
 * "Main" regions.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { Link, Outlet, useLocation } from "react-router";
import { useServerWarmup, WarmupNotice } from "../lib/warmup";
import { SESSION_EXPIRED_EVENT, apiPost, apiGet } from "../api/client";
import { clearSession, readSession, saveSession, type Session } from "../api/session";
import { AccountDialog } from "../features/account/AccountDialog";
import { CurrencyProvider, useCurrencySettings } from "../lib/currency";
import type { VendorProfile } from "../api/types";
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

/** Match the desktop breakpoint in JS so the document contains one navigation. */
function useIsDesktop() {
  // Read the breakpoint before the first paint, so a desktop does not flash the
  // phone frame and then replace it.
  const [desktop, setDesktop] = useState(() => window.matchMedia?.("(min-width: 1024px)").matches ?? false);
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

/** The wordmark: a leaf and the name. No icon tile, no second asset. */
export function Wordmark() {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon name="leaf" size={20} strokeWidth={2.1} className="text-brand" />
      <span className="font-display text-[1.3125rem] leading-none font-semibold tracking-[-0.045em] text-ink">
        Salvage
      </span>
    </span>
  );
}

function DesktopTab({ tab, current }: { tab: Tab; current: boolean }) {
  return (
    <Link
      to={tab.to}
      aria-current={current ? "page" : undefined}
      className={`flex min-h-11 items-center gap-2 rounded-full px-3.5 text-[0.875rem] font-semibold transition-colors ${
        current ? "bg-surface text-ink shadow-[0_1px_3px_rgba(23,26,23,0.10)]" : "text-ink-2 hover:text-ink"
      }`}
    >
      <Icon name={tab.icon} size={17} strokeWidth={2} />
      {tab.label}
    </Link>
  );
}

function MobileTab({ tab, current }: { tab: Tab; current: boolean }) {
  return (
    <Link
      to={tab.to}
      aria-current={current ? "page" : undefined}
      className={`flex min-h-[3.375rem] flex-1 flex-col items-center justify-center gap-1 rounded-[12px] text-[0.6875rem] font-semibold transition-colors ${
        current ? "text-brand" : "text-ink-3 hover:text-ink"
      }`}
    >
      <Icon name={tab.icon} size={23} strokeWidth={current ? 2.15 : 1.9} />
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
      <div className="relative z-10 flex min-h-dvh flex-col items-center justify-center gap-7 px-6">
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
          <p role="status" className="flex items-center gap-2.5 text-[0.875rem] text-ink-3">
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
      className={`flex-1 ${desktop ? "mx-auto w-full max-w-[68rem] px-8 pt-8 pb-16" : "px-4 pt-5 pb-[calc(5.75rem+env(safe-area-inset-bottom))]"}`}
    >
      <WarmupNotice state={warmup} />
      <Outlet />
    </main>
  );

  return (
    <CurrencyProvider settings={currencySettings.data}>
      {settings}
      {desktop ? (
        <div className="relative z-10 flex min-h-dvh flex-col">
          <header className="bar-blur sticky top-0 z-30 border-b border-rule/80">
            <div className="mx-auto flex h-16 w-full max-w-[68rem] items-center gap-6 px-8">
              <Link to="/scan" className="flex min-h-11 items-center rounded-[10px]" aria-label="Salvage, go to Scan">
                <Wordmark />
              </Link>
              <nav aria-label="Main" className="flex items-center gap-0.5 rounded-full bg-sunk/80 p-1">
                {TABS.map((tab) => (
                  <DesktopTab key={tab.to} tab={tab} current={current(tab)} />
                ))}
              </nav>
              <button
                type="button"
                onClick={() => setAccountOpen(true)}
                aria-label="Settings"
                className="ml-auto inline-flex h-11 w-11 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-sunk hover:text-ink"
              >
                <Icon name="sliders" size={20} strokeWidth={1.9} />
              </button>
            </div>
          </header>
          {page}
        </div>
      ) : (
        <div className="relative z-10 flex min-h-dvh flex-col">
          <header className="bar-blur sticky top-0 z-30 border-b border-rule/70">
            <div className="flex h-14 items-center gap-3 px-4">
              <Link to="/scan" className="inline-flex min-h-11 items-center rounded-[10px]" aria-label="Salvage, go to Scan">
                <Wordmark />
              </Link>
              <div className="flex-1" />
              <button
                type="button"
                onClick={() => setAccountOpen(true)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-sunk hover:text-ink"
                aria-label="Settings"
              >
                <Icon name="sliders" size={20} strokeWidth={1.9} />
              </button>
            </div>
          </header>

          {page}

          <nav
            aria-label="Main"
            className="bar-blur fixed inset-x-0 bottom-0 z-40 border-t border-rule/80 px-3 pb-[env(safe-area-inset-bottom)] pt-1"
          >
            <div className="mx-auto flex w-full max-w-md items-stretch gap-1">
              {TABS.map((tab) => (
                <MobileTab key={tab.to} tab={tab} current={current(tab)} />
              ))}
            </div>
          </nav>
        </div>
      )}
    </CurrencyProvider>
  );
}
