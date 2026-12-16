/**
 * The application shell.
 *
 * There is no sign-up. The first request opens the stall, so a visitor lands on
 * the work rather than a form. The shell has no settings surface: the only
 * choices a vendor makes are about the batch in front of them, and they are made
 * on the screen that needs them. Money is shown in the currency the stall
 * records in — Rwandan francs — so there is no display currency to switch.
 *
 * Two frames, chosen structurally rather than by CSS: a phone gets a quiet top
 * bar and a bottom tab bar; a desktop gets one ruled left rail. Only one
 * navigation landmark exists at a time.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useLocation } from "react-router";
import { useServerWarmup, WarmupNotice } from "../lib/warmup";
import { SESSION_EXPIRED_EVENT, apiPost } from "../api/client";
import { clearSession, readSession, saveSession, type Session } from "../api/session";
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

/** The wordmark: a stamped leaf block and the name. No second asset. */
export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="flex h-8 w-8 shrink-0 items-center justify-center border border-tomato bg-tomato text-paper"
      >
        <Icon name="leaf" size={17} strokeWidth={2.2} />
      </span>
      <span className="flex flex-col">
        <span
          className={`font-display leading-none font-medium tracking-[-0.035em] text-ink ${
            compact ? "text-[1.375rem]" : "text-[1.625rem]"
          }`}
        >
          Salvage
        </span>
        {compact ? null : (
          <span className="mt-1 text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-ink-3">
            Market ledger
          </span>
        )}
      </span>
    </span>
  );
}

function RailTab({ tab, current }: { tab: Tab; current: boolean }) {
  return (
    <Link
      to={tab.to}
      aria-current={current ? "page" : undefined}
      className={`group flex min-h-12 items-center gap-3 border-l-2 py-2 pl-3 pr-2 transition-colors ${
        current ? "border-tomato text-ink" : "border-transparent text-ink-2 hover:border-rule-strong hover:text-ink"
      }`}
    >
      <Icon
        name={tab.icon}
        size={17}
        strokeWidth={current ? 2.2 : 1.8}
        className={current ? "text-tomato-ink" : "text-ink-3 group-hover:text-ink-2"}
      />
      <span className="font-display text-[1.25rem] leading-none">{tab.label}</span>
    </Link>
  );
}

function MobileTab({ tab, current }: { tab: Tab; current: boolean }) {
  return (
    <Link
      to={tab.to}
      aria-current={current ? "page" : undefined}
      className={`relative flex min-h-[3.5rem] flex-1 flex-col items-center justify-center gap-1 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] transition-colors ${
        current ? "text-ink" : "text-ink-3"
      }`}
    >
      {current ? (
        <span aria-hidden="true" className="absolute inset-x-4 top-0 h-0.5 bg-tomato" />
      ) : null}
      <Icon name={tab.icon} size={20} strokeWidth={current ? 2.2 : 1.8} />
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
      <div className="relative z-10 flex min-h-dvh flex-col items-center justify-center gap-8 px-6">
        <Wordmark />
        {bootError ? (
          <div role="alert" className="flex max-w-sm flex-col items-center gap-4 text-center">
            <p className="text-[0.9375rem] leading-relaxed text-ink-2">
              Could not open the stall. The server may still be waking up.
            </p>
            <Button variant="primary" size="lg" onClick={() => void enterStall()} icon="refresh">
              Try again
            </Button>
          </div>
        ) : (
          <p role="status" className="flex items-center gap-2.5 text-[0.75rem] font-semibold uppercase tracking-[0.1em] text-ink-3">
            <span className="h-1.5 w-1.5 animate-pulse bg-tomato" aria-hidden="true" />
            Opening your stall
          </p>
        )}
      </div>
    );
  }

  const current = (tab: Tab) => (tab.owns ? tab.owns(pathname) : pathname === tab.to);
  const page = (
    <main
      id="main"
      className={`flex-1 ${desktop ? "mx-auto w-full max-w-[74rem] px-10 pt-10 pb-20" : "px-4 pt-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))]"}`}
    >
      <WarmupNotice state={warmup} />
      <Outlet />
    </main>
  );

  return (
    <>
      {desktop ? (
        <div className="relative z-10 flex min-h-dvh">
          <aside className="fixed inset-y-0 left-0 z-30 hidden w-[16.5rem] flex-col border-r border-rule bg-paper px-5 py-7 lg:flex">
            <Link to="/scan" className="inline-flex w-fit" aria-label="Salvage, go to Scan">
              <Wordmark />
            </Link>

            <nav aria-label="Main" className="mt-12 flex flex-col gap-0.5">
              {TABS.map((tab) => (
                <RailTab key={tab.to} tab={tab} current={current(tab)} />
              ))}
            </nav>

            <div className="mt-auto flex flex-col gap-5 border-t border-rule pt-5">
              <div>
                <p className="eyebrow text-ink-3">The record</p>
                <p className="mt-1.5 text-[0.75rem] leading-relaxed text-ink-2">
                  Every amount is in Rwandan francs. Recorded actions are estimates, not sales.
                </p>
              </div>
              <Link
                to="/method"
                className="inline-flex min-h-11 items-center gap-1.5 text-[0.75rem] font-semibold uppercase tracking-[0.07em] text-ink-2 transition-colors hover:text-tomato-ink"
              >
                <Icon name="info" size={14} strokeWidth={2} />
                How this works
              </Link>
              <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-ink-3">
                RWF · Unit of record
              </p>
            </div>
          </aside>

          <div className="flex min-h-dvh w-full flex-col lg:pl-[16.5rem]">{page}</div>
        </div>
      ) : (
        <div className="relative z-10 flex min-h-dvh flex-col">
          <header className="sticky top-0 z-30 border-b border-rule bg-paper">
            <div className="flex h-14 items-center justify-between gap-3 px-4">
              <Link to="/scan" className="inline-flex min-h-11 items-center" aria-label="Salvage, go to Scan">
                <Wordmark compact />
              </Link>
              <span className="px-1 text-[0.6875rem] font-semibold uppercase tracking-[0.12em] text-ink-3">
                RWF
              </span>
            </div>
          </header>

          {page}

          <nav
            aria-label="Main"
            className="fixed inset-x-0 bottom-0 z-40 border-t border-rule bg-paper px-2 pb-[env(safe-area-inset-bottom)]"
          >
            <div className="mx-auto flex w-full max-w-md items-stretch">
              {TABS.map((tab) => (
                <MobileTab key={tab.to} tab={tab} current={current(tab)} />
              ))}
            </div>
          </nav>
        </div>
      )}
    </>
  );
}
