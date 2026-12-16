import { describe, expect, it } from "vitest";
import { formatRwf } from "./currency";
import { localizeRwf } from "./format";

const RATE = { rwf_per_usd: 1478.66, retrieved_at: "2026-12-14T00:00:00Z", provider: "exchangerate-api.com" };

describe("localizeRwf", () => {
  it("converts every RWF amount in engine prose when the display currency is USD", () => {
    const usd = (value: number) => formatRwf(value, "USD", RATE);
    expect(localizeRwf("Expected to recover about 1 270 RWF, 40 RWF more.", usd)).toBe(
      "Expected to recover about US$ 0.86, US$ 0.03 more.",
    );
  });

  it("keeps a per-kilogram suffix", () => {
    const usd = (value: number) => formatRwf(value, "USD", RATE);
    expect(localizeRwf("Sell at 648 RWF/kg or more.", usd)).toBe("Sell at US$ 0.44/kg or more.");
  });

  it("is a no-op when the vendor reads RWF", () => {
    const rwf = (value: number) => formatRwf(value, "RWF", null);
    expect(localizeRwf("Expected to recover about 1 270 RWF.", rwf)).toBe(
      "Expected to recover about 1 270 RWF.",
    );
  });

  it("handles the thin space the engine uses to group thousands", () => {
    const usd = (value: number) => formatRwf(value, "USD", RATE);
    expect(localizeRwf("about 1\u202f270 RWF", usd)).toBe("about US$ 0.86");
  });

  it("leaves prose without amounts alone", () => {
    const usd = (value: number) => formatRwf(value, "USD", RATE);
    const text = "Sell to the processor, who pays after inspecting it at pickup.";
    expect(localizeRwf(text, usd)).toBe(text);
  });
});
