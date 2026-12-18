/**
 * The application shell.
 *
 * A dark stall after hours: a soft sidebar on desktop, a raised scan button in
 * the phone tab bar. There is no settings surface and no fake control. The only
 * choices are about the batch in front of the vendor.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useLocation } from "react-router";
import { useServerWarmup, WarmupNotice } from "../lib/warmup";
import { SESSION_EXPIRED_EVENT, apiPost } from "../api/client";
import { clearSession, readSession, saveSession, type Session } from "../api/session";
import type { Currency } from "../api/types";
import {
  CurrencyProvider,
  readDisplayCurrency,
  rememberDisplayCurrency,
  useCurrencySettings,
} from "../lib/currency";
import { Icon, type IconName } from "../design/Icon";
import { Button } from "../design/Button";

type Tab = {
  to: string;
  label: string;
  icon: IconName;
  owns?: (pathname: string) => boolean;
};

const inStock = (pathname: string) => pathname === "/stock" || pathname.startsWith("/batch/");

const TABS: Tab[] = [
  { to: "/scan", label: "Scan", icon: "scan" },
  { to: "/stock", label: "Stock", icon: "box", owns: inStock },
  { to: "/impact", label: "Impact", icon: "ledger" },
];

/**
 * The phone bar keeps the raised scan action in the middle. The DOM order stays
 * Scan, Stock, Impact (so it reads sensibly to a screen reader); CSS moves Stock
 * to the left and Impact to the right.
 */
const phoneOrder = (to: string) => (to === "/stock" ? "order-1" : to === "/scan" ? "order-2" : "order-3");

const CURRENCIES: Currency[] = ["RWF", "USD"];

/** The two display currencies, always visible in the top right. */
function CurrencySwitch({
  value,
  onChange,
}: {
  value: Currency;
  onChange: (currency: Currency) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Display currency"
      className="inline-flex shrink-0 items-center rounded-full border border-white/10 bg-white/[0.045] p-0.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
    >
      {CURRENCIES.map((option) => {
        const current = value === option;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={current}
            onClick={() => onChange(option)}
            className={`inline-flex min-h-11 items-center rounded-full px-3 text-[0.75rem] font-semibold transition-all duration-200 ${
              current
                ? "bg-[linear-gradient(140deg,#F8CD80,#E2A34B)] text-[#1a1208] shadow-[0_6px_16px_-6px_rgba(240,180,92,0.7)]"
                : "text-ink-3 hover:text-ink"
            }`}
          >
            {option}
          </button>
        );
      })}
    </div>
  );
}

type StallSession = { vendor_id: string; name: string; token: string };

function useIsDesktop() {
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

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-3">
      <span
        aria-hidden="true"
        className={`relative flex shrink-0 items-center justify-center rounded-[16px] bg-[linear-gradient(140deg,#F8CD80_0%,#DFA14A_55%,#A96B25_100%)] text-[#1a1208] shadow-[0_12px_30px_-8px_rgba(240,180,92,0.6),inset_0_1px_0_rgba(255,255,255,0.45)] ${
          compact ? "h-9 w-9 rounded-[13px]" : "h-11 w-11"
        }`}
      >
        <Icon name="leaf" size={22} strokeWidth={2.2} />
      </span>
      <span className="flex flex-col">
        <span
          className={`font-display leading-none font-semibold tracking-[-0.02em] text-ink ${
            compact ? "text-[1.3rem]" : "text-[1.45rem]"
          }`}
        >
          Salvage
        </span>
        {compact ? null : (
          <span className="mt-1 text-[0.6875rem] font-medium tracking-[0.02em] text-ink-3">
            Rescue produce value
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
      className={`group relative flex min-h-12 items-center gap-3 rounded-[15px] px-4 text-[0.9rem] font-semibold transition-all duration-200 ${
        current ? "bg-white/[0.065] text-ink" : "text-ink-2 hover:bg-white/[0.035] hover:text-ink"
      }`}
    >
      {current ? (
        <span
          aria-hidden="true"
          className="absolute -left-[22px] top-[22%] bottom-[22%] w-[3px] rounded-full bg-[linear-gradient(180deg,#F8CD80,#C78632)] shadow-[0_0_14px_rgba(240,180,92,0.55)]"
        />
      ) : null}
      <Icon name={tab.icon} size={20} strokeWidth={current ? 2.1 : 1.9} className={current ? "text-brand" : ""} />
      {tab.label}
    </Link>
  );
}

function MobileTab({ tab, current }: { tab: Tab; current: boolean }) {
  if (tab.to === "/scan") {
    return (
      <Link
        to={tab.to}
        aria-current={current ? "page" : undefined}
        className={`relative flex flex-col items-center justify-center gap-1 text-[0.6875rem] font-semibold ${phoneOrder(tab.to)}`}
      >
        <span
          className={`-mt-7 flex h-[3.6rem] w-[3.6rem] items-center justify-center rounded-[20px] bg-[linear-gradient(140deg,#F8CD80,#DFA14A_55%,#B97A2E)] text-[#1a1208] shadow-[0_16px_34px_-8px_rgba(240,180,92,0.65),inset_0_1px_0_rgba(255,255,255,0.45)] transition-transform duration-200 ${
            current ? "-translate-y-0.5" : ""
          }`}
        >
          <Icon name="scan" size={24} strokeWidth={2.2} />
        </span>
        <span className={current ? "text-brand" : "text-ink-3"}>{tab.label}</span>
      </Link>
    );
  }
  return (
    <Link
      to={tab.to}
      aria-current={current ? "page" : undefined}
      className={`flex min-h-[3.5rem] flex-col items-center justify-center gap-1 text-[0.6875rem] font-semibold transition-colors ${phoneOrder(
        tab.to,
      )} ${current ? "text-brand" : "text-ink-3"}`}
    >
      <Icon name={tab.icon} size={22} strokeWidth={current ? 2.2 : 1.9} />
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
  const [chosenCurrency, setChosenCurrency] = useState<Currency | null>(readDisplayCurrency);
  const currencySettings = useCurrencySettings(session !== null);
  const currency = chosenCurrency ?? currencySettings.data?.currency ?? "RWF";

  const chooseCurrency = useCallback((next: Currency) => {
    setChosenCurrency(next);
    rememberDisplayCurrency(next);
  }, []);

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
          <div role="alert" className="card flex max-w-sm flex-col items-center gap-4 px-6 py-6 text-center">
            <p className="text-[0.9rem] leading-relaxed text-ink-2">
              Could not open the stall. The server may still be waking up.
            </p>
            <Button variant="primary" size="lg" onClick={() => void enterStall()} icon="refresh">
              Try again
            </Button>
          </div>
        ) : (
          <p
            role="status"
            className="inline-flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-[0.75rem] font-medium text-ink-2"
          >
            <span className="h-2 w-2 animate-pulse rounded-full bg-brand shadow-[0_0_10px_rgba(240,180,92,0.7)]" aria-hidden="true" />
            Opening your stall
          </p>
        )}
      </div>
    );
  }

  const current = (tab: Tab) => (tab.owns ? tab.owns(pathname) : pathname === tab.to);
  const page = (
    <CurrencyProvider settings={currencySettings.data} currency={chosenCurrency ?? undefined}>
      <main
        id="main"
        className={`flex-1 ${desktop ? "mx-auto w-full max-w-[68rem] px-[3.25rem] pt-3 pb-20" : "px-5 pt-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))]"}`}
      >
        <WarmupNotice state={warmup} />
        <Outlet />
      </main>
    </CurrencyProvider>
  );

  return (
    <>
      {desktop ? (
        <div className="relative z-10 mx-auto grid min-h-dvh w-full max-w-[1460px] lg:grid-cols-[17rem_minmax(0,1fr)]">
          <aside className="sticky top-0 flex h-dvh flex-col gap-1.5 border-r border-white/[0.06] px-5 py-8">
            <Link to="/scan" className="mb-7 inline-flex w-fit px-2" aria-label="Salvage, go to Scan">
              <Wordmark />
            </Link>

            <nav aria-label="Main" className="flex flex-col gap-1">
              {TABS.map((tab) => (
                <RailTab key={tab.to} tab={tab} current={current(tab)} />
              ))}
            </nav>

            <div className="mt-auto flex flex-col gap-4">
              <Link
                to="/method"
                className="rounded-[20px] border border-leaf/15 bg-[linear-gradient(160deg,rgba(116,214,161,0.1),rgba(116,214,161,0.03))] p-4 transition-colors hover:border-leaf/25"
              >
                <span className="flex items-center gap-2 text-[0.8125rem] font-semibold text-leaf-ink">
                  <Icon name="info" size={15} strokeWidth={2} />
                  How this works
                </span>
                <span className="mt-1.5 block text-[0.75rem] leading-relaxed text-ink-2">
                  The model, the decision rule, and the simulated benchmark.
                </span>
              </Link>
              <p className="px-2 text-[0.6875rem] font-medium text-ink-3">
                Amounts in {currency === "USD" ? "US dollars" : "Rwandan francs"} · estimates, not sales
              </p>
            </div>
          </aside>

          <div className="flex min-h-dvh w-full flex-col">
            <div className="mx-auto flex w-full max-w-[68rem] shrink-0 justify-end px-[3.25rem] pt-4">
              <CurrencySwitch value={currency} onChange={chooseCurrency} />
            </div>
            {page}
          </div>
        </div>
      ) : (
        <div className="relative z-10 flex min-h-dvh flex-col">
          <header className="px-5 pt-3 pb-2">
            <div className="flex min-h-11 items-center justify-between">
              <Link to="/scan" className="inline-flex min-h-11 items-center" aria-label="Salvage, go to Scan">
                <Wordmark compact />
              </Link>
              <CurrencySwitch value={currency} onChange={chooseCurrency} />
            </div>
          </header>

          {page}

          <nav
            aria-label="Main"
            className="bar-blur fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.06] px-3 pb-[env(safe-area-inset-bottom)] pt-1"
          >
            <div className="mx-auto grid w-full max-w-md grid-cols-3 items-stretch">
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
