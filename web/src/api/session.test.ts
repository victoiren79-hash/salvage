import { describe, expect, it, beforeEach, vi } from "vitest";
import { authHeaders, clearSession, readSession, saveSession } from "./session";

/**
 * The token is the vendor's own credential, and the audit found the frontend had
 * none at all. These tests pin the parts that matter: the header is only sent when
 * there is a token, signing out actually removes it, and the module ships no
 * hardcoded secret.
 */

describe("the vendor session", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("sends no Authorization header when signed out", () => {
    expect(readSession()).toBeNull();
    expect(authHeaders()).toEqual({});
  });

  it("sends the saved token as a bearer header", () => {
    saveSession({ token: "slv_abc123", name: "Mukamana stall" });
    expect(authHeaders()).toEqual({ Authorization: "Bearer slv_abc123" });
  });

  it("remembers the stall name for the header bar", () => {
    saveSession({ token: "slv_abc123", name: "Mukamana stall" });
    expect(readSession()).toEqual({ token: "slv_abc123", name: "Mukamana stall" });
  });

  it("signing out removes the token, not just the visible name", () => {
    saveSession({ token: "slv_abc123", name: "Mukamana stall" });
    clearSession();
    expect(readSession()).toBeNull();
    expect(authHeaders()).toEqual({});
    expect(window.localStorage.getItem("salvage.vendor.token")).toBeNull();
  });

  it("does not treat an empty stored token as a session", () => {
    window.localStorage.setItem("salvage.vendor.token", "");
    expect(readSession()).toBeNull();
  });

  it("survives storage being unavailable", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("private mode");
    });
    expect(() => readSession()).not.toThrow();
    expect(readSession()).toBeNull();
    getItem.mockRestore();
  });

  it("ships no hardcoded token in the module", async () => {
    // A literal token in the bundle would be a leaked credential, not an auth system.
    const source = await import("./session.ts?raw");
    const text = (source as { default: string }).default;
    expect(text).not.toMatch(/slv_[A-Za-z0-9_-]{10,}/);
  });
});
