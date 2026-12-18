import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet } from "../api/client";
import type { Health } from "../api/types";

type Warmup = "checking" | "awake" | "waking" | "down";

/** How many times to retry a cold start before declaring the server down. */
const RETRIES = 4;
const RETRY_DELAY_MS = 2500;
/**
 * How often to look again once the server was declared down.
 *
 * The audit found the banner stuck: after the API came back, Stock loaded fine but
 * the page still said "The server is unreachable". A warning that outlives its
 * cause teaches people to ignore warnings.
 */
const RECOVERY_POLL_MS = 15_000;

/**
 * Free-tier backends sleep. Ping /health once on load and keep a small, honest
 * note visible while the server is waking, so the first tap is not wasted.
 *
 * The state is never latched: `waking` and `down` both keep probing, so a server
 * that recovers is noticed and the notice disappears on its own. `down` probes
 * more slowly than `waking`, because a dead server should not be polled every
 * couple of seconds forever.
 *
 * The Impact screen never depends on this: it reads committed JSON.
 */
export function useServerWarmup(): Warmup {
  const [state, setState] = useState<Warmup>("checking");
  /** Set when the component unmounts, so a late reply cannot set state. */
  const stopped = useRef(false);
  const timer = useRef<number | null>(null);

  const probe = useCallback(async (attemptsLeft: number) => {
    if (stopped.current) return;
    try {
      await apiGet<Health>("/health");
      if (!stopped.current) setState("awake");
      return;
    } catch {
      if (stopped.current) return;
      if (attemptsLeft > 0) {
        setState("waking");
        timer.current = window.setTimeout(() => void probe(attemptsLeft - 1), RETRY_DELAY_MS);
      } else {
        // Out of quick retries. Keep looking, slowly: the server may still come back.
        setState("down");
        timer.current = window.setTimeout(() => void probe(0), RECOVERY_POLL_MS);
      }
    }
  }, []);

  useEffect(() => {
    stopped.current = false;
    void probe(RETRIES);
    return () => {
      stopped.current = true;
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [probe]);

  return state;
}

export function WarmupNotice({ state }: { state: Warmup }) {
  if (state === "awake" || state === "checking") return null;
  return (
    <p
      role="status"
      aria-live="polite"
      className="mb-4 rounded-[16px] border border-amber/20 bg-amber/10 px-4 py-3 text-[0.8125rem] leading-relaxed text-ink-2"
    >
      {state === "waking"
        ? "Waking up the server… this can take a few seconds on the free tier."
        : "The server is unreachable. It keeps retrying; Impact still works, and scanning and decisions come back when it does."}
    </p>
  );
}
