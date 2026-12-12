import { describe, expect, it, vi, afterEach } from "vitest";
import { ApiError, apiGet } from "./client";

/**
 * A request that never reaches the server must say something a vendor can act on.
 *
 * Found in a real browser run: with the API unreachable, the sign-in screen showed
 * the browser's own "Failed to fetch", which names no cause and suggests no action.
 * These are the regression tests for the message and the code behind it.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("an unreachable server", () => {
  it("reports a network failure as its own code, not as an HTML parse error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(apiGet("/batches")).rejects.toMatchObject({
      code: "network_unreachable",
      status: 0,
    });
  });

  it("does not pass the browser's wording through to the vendor", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    try {
      await apiGet("/batches");
      throw new Error("should have thrown");
    } catch (caught) {
      expect(caught).toBeInstanceOf(ApiError);
      const message = (caught as ApiError).message;
      expect(message).not.toBe("Failed to fetch");
      expect(message).toMatch(/check your connection/i);
    }
  });

  it("still reports a server answer as that answer, not as a network failure", async () => {
    // A 500 with a JSON body is the server speaking; it must not be relabelled.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({ detail: { code: "boom", message: "it broke" } }),
      } as Response),
    );
    await expect(apiGet("/batches")).rejects.toMatchObject({ code: "boom", status: 500 });
  });
});
