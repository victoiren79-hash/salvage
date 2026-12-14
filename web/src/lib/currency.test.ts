/**
 * Currency formatting.
 *
 * The rule under test: RWF is the unit of record and USD is a conversion of it. So
 * converting to USD must divide by the rate, showing RWF must leave the figure
 * alone, and an action recorded under an older rate must convert at that rate rather
 * than today's.
 *
 * These are unit tests of `formatRwf`; the screens are tested through it.
 */

import { describe, expect, it } from "vitest";
import { formatRwf } from "./currency";

const RATE = { rwf_per_usd: 1500, retrieved_at: "2026-12-14T00:02:31Z", provider: "test" };

describe("formatRwf: RWF is the unit of record", () => {
  it("shows a franc amount with thin-space separators", () => {
    expect(formatRwf(15400, "RWF", RATE)).toBe("15 400 RWF");
  });

  it("leaves the figure untouched, whatever the rate is", () => {
    expect(formatRwf(15400, "RWF", RATE)).toBe(formatRwf(15400, "RWF", null));
  });

  it("rounds to whole francs", () => {
    expect(formatRwf(15400.4, "RWF", RATE)).toBe("15 400 RWF");
    expect(formatRwf(15400.6, "RWF", RATE)).toBe("15 401 RWF");
  });

  it("can omit the unit for a column that carries it in its header", () => {
    expect(formatRwf(1200, "RWF", RATE, { unit: false })).toBe("1 200");
  });
});

describe("formatRwf: USD is a conversion", () => {
  it("divides by the rate", () => {
    expect(formatRwf(1500, "USD", RATE)).toBe("US$ 1.00");
    expect(formatRwf(3000, "USD", RATE)).toBe("US$ 2.00");
  });

  it("shows cents, because a dollar has them", () => {
    expect(formatRwf(1000, "USD", RATE)).toBe("US$ 0.67");
  });

  it("converts at whichever rate it is given, so a record keeps its own", () => {
    // Same franc figure, two rates: the caller decides, and the ledger passes the
    // rate stored on the action rather than today's.
    const oldRate = { rwf_per_usd: 1000, retrieved_at: "2026-01-01T00:00:00Z", provider: "test" };
    expect(formatRwf(1500, "USD", oldRate)).toBe("US$ 1.50");
    expect(formatRwf(1500, "USD", RATE)).toBe("US$ 1.00");
  });

  it("refuses to print a dollar sign over a figure it cannot convert", () => {
    // No rate: the honest answer is the unit of record, not a fabricated conversion.
    expect(formatRwf(1500, "USD", null)).toBe("1,500 RWF");
  });

  it("can round to whole dollars when a figure is a headline", () => {
    expect(formatRwf(1500, "USD", RATE, { whole: true })).toBe("US$ 1");
  });
});

describe("formatRwf: nothing to show", () => {
  it("renders a dash for a missing amount in either currency", () => {
    expect(formatRwf(null, "RWF", RATE)).toBe("—");
    expect(formatRwf(undefined, "USD", RATE)).toBe("—");
    expect(formatRwf(Number.NaN, "USD", RATE)).toBe("—");
  });
});
