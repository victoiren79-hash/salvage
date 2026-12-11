import { useEffect, useState } from "react";
import { apiGet } from "../api/client";
import type { Health } from "../api/types";

type Warmup = "checking" | "awake" | "waking" | "down";

/**
 * Free-tier backends sleep. Ping /health once on load and keep a small, honest
 * note visible while the server is waking, so the first tap is not wasted.
 * The Impact screen never depends on this: it reads committed JSON.
 */
export function useServerWarmup(): Warmup {
  const [state, setState] = useState<Warmup>("checking");
  useEffect(() => {
    let cancelled = false;
    const attempt = async (retries: number): Promise<void> => {
      try {
        await apiGet<Health>("/health");
        if (!cancelled) setState("awake");
      } catch {
        if (cancelled) return;
        if (retries > 0) {
          setState("waking");
          window.setTimeout(() => void attempt(retries - 1), 2500);
        } else {
          setState("down");
        }
      }
    };
    void attempt(4);
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

export function WarmupNotice({ state }: { state: Warmup }) {
  if (state === "awake" || state === "checking") return null;
  return (
    <p
      role="status"
      aria-live="polite"
      className="rounded-control bg-card px-3 py-2 text-center text-xs text-ink-muted"
    >
      {state === "waking"
        ? "Waking up the server… this can take a few seconds on the free tier."
        : "The server is unreachable. Impact still works; scanning and decisions need the server."}
    </p>
  );
}
