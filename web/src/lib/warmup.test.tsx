/**
 * The warm-up notice must not outlive the condition it describes.
 *
 * The audit found the API restarted and Stock loading normally while the page still
 * read "The server is unreachable". A warning that stays after its cause is gone
 * teaches people to ignore warnings, which is worse than no warning.
 *
 * These tests drive the real hook with fake timers. The retry schedule is measured
 * in seconds, and a test that actually waits is a test nobody runs.
 */

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useServerWarmup } from "./warmup";

const healthy = (ok: boolean) =>
  ({ ok, status: ok ? 200 : 503, json: async () => ({ status: "ok", version: "0.1.0", model_loaded: true, storage_ready: true }) }) as unknown as Response;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("server warm-up", () => {
  it("is awake when the first check succeeds", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => healthy(true)));
    const { result } = renderHook(() => useServerWarmup());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toBe("awake");
  });

  it("says it is waking while it retries, then down", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useServerWarmup());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toBe("waking");

    // Four retries, 2.5 s apart, then "down".
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    expect(result.current).toBe("down");
  });

  it("clears the warning when the server comes back after being declared down", async () => {
    /**
     * The audit's exact sequence: down, then the API returns. The old hook stopped
     * polling after its retries, so nothing could ever clear the banner.
     */
    let reachable = false;
    const fetchMock = vi.fn(async () => {
      if (!reachable) throw new Error("offline");
      return healthy(true);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useServerWarmup());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    expect(result.current).toBe("down");

    // The server comes back while the page is open.
    reachable = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_000);
    });
    expect(result.current).toBe("awake");
  });

  it("keeps probing slowly while down instead of giving up", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useServerWarmup());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const afterFirst = fetchMock.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    // Several more probes in a minute: the banner is not latched on one failure.
    expect(fetchMock.mock.calls.length).toBeGreaterThan(afterFirst + 2);
  });

  it("clears the warning when a single retry succeeds after the first failure", async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error("cold start");
      return healthy(true);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useServerWarmup());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toBe("waking");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(result.current).toBe("awake");
  });
});
