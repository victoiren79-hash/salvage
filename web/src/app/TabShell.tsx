import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { NavLink, Outlet } from "react-router";
import { useServerWarmup, WarmupNotice } from "../lib/warmup";
import { clearSession, readSession, type Session } from "../api/session";
import { SignInPage } from "../features/auth/SignInPage";

type Tab = {
  to: string;
  label: string;
  icon: React.ReactNode;
};

function TabIcon({ kind }: { kind: Tab["label"] }) {
  const common = {
    viewBox: "0 0 24 24",
    className: "h-6 w-6",
    "aria-hidden": true as const,
    focusable: false as const,
  };
  if (kind === "Scan") {
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M4 8V6a2 2 0 0 1 2-2h2" />
        <path d="M16 4h2a2 2 0 0 1 2 2v2" />
        <path d="M20 16v2a2 2 0 0 1-2 2h-2" />
        <path d="M8 20H6a2 2 0 0 1-2-2v-2" />
        <circle cx="12" cy="12" r="3.5" />
      </svg>
    );
  }
  if (kind === "Stock") {
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5z" />
        <path d="M4 8.5 12 13l8-4.5" />
        <path d="M12 13v7" />
      </svg>
    );
  }
  return (
    <svg {...common} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M4 20h16" />
      <path d="M6 16v-5" />
      <path d="M11 16V8" />
      <path d="M16 16v-8" />
      <path d="M21 16V5" />
    </svg>
  );
}

const TABS: Tab[] = [
  { to: "/scan", label: "Scan", icon: <TabIcon kind="Scan" /> },
  { to: "/stock", label: "Stock", icon: <TabIcon kind="Stock" /> },
  { to: "/impact", label: "Impact", icon: <TabIcon kind="Impact" /> },
];

export function TabShell() {
  const [session, setSession] = useState<Session | null>(() => readSession());
  const warmup = useServerWarmup();
  const queryClient = useQueryClient();

  /**
   * Sign out: drop the token **and** the cached rows.
   *
   * The token alone was not enough. React Query keeps the last vendor's batches
   * and ledger under keys that do not name the vendor ("batches", "impact"), so
   * signing out and registering a second stall on the same device could show the
   * first stall's stock for a moment before the refetch replaced it. Nothing was
   * ever fetched with the wrong token, but showing another stall's numbers at all
   * is a leak a vendor would have no way to explain.
   */
  const signedOut = useCallback(() => {
    clearSession();
    queryClient.clear();
    setSession(null);
  }, [queryClient]);

  if (session === null) {
    return <SignInPage onSignedIn={setSession} />;
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col">
      <header className="flex items-center justify-between border-b border-line bg-paper px-4 py-3">
        <span className="text-lg font-bold tracking-tight text-brand">Salvage</span>
        <div className="flex items-center gap-3">
          {session.name && <span className="text-xs text-ink-muted">{session.name}</span>}
          <button
            type="button"
            onClick={signedOut}
            className="text-xs font-semibold text-ink-muted underline"
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="flex-1 px-4 pt-4 pb-[calc(72px+env(safe-area-inset-bottom))]">
        <div className="mb-3">
          <WarmupNotice state={warmup} />
        </div>
        <Outlet />
      </main>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 border-t border-line bg-paper"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="mx-auto flex w-full max-w-[480px]">
          {TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              className="relative flex min-h-tap flex-1 flex-col items-center justify-center gap-0.5 py-1 text-ink-muted"
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-brand"
                    />
                  )}
                  {tab.icon}
                  <span className={isActive ? "text-sm font-semibold text-brand" : "text-sm"}>
                    {tab.label}
                  </span>
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
