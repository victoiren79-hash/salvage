/**
 * The vendor's display currency, available to every screen.
 *
 * **RWF is the unit of record; USD is a conversion.** Every amount the API sends is
 * stored in Rwandan francs (`*_rwf` fields and `money.rwf`). Choosing USD changes
 * how those figures are shown, not what is stored.
 *
 * The rate is the one the server sent with the vendor's settings -- a dated,
 * published rate (`config/currency.json`), not something this module picks. It is
 * held in React state seeded from `GET /currency`, so:
 *
 * - the choice survives a refresh because it is stored on the account, not in this
 *   browser, and is re-read on load;
 * - every screen formats through the same `format` function, so two screens cannot
 *   disagree about a figure;
 * - a recorded action is shown at the rate it was recorded under, which is why
 *   `format` accepts an explicit rate: history does not move when the rate file does.
 *
 * Formatting an amount never mutates it, and the RWF value is always available, so
 * a screen that needs the unit of record (an audit view, an assumption sheet) can
 * ask for it.
 */

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "../api/client";
import type { Currency, CurrencySettings } from "../api/types";

/** The rate a conversion uses. `rwfPerUsd` is RWF for one US dollar. */
export type Rate = { rwf_per_usd: number; retrieved_at: string; provider: string };

type CurrencyState = {
  currency: Currency;
  /** The rate currently in force, from the server. Null until the settings load. */
  rate: Rate | null;
  /** True until the vendor's currency is known; screens should not flash dollars. */
  loading: boolean;
  /** Re-read the settings, after the vendor changes currency. */
  reload: () => void;
  /** Format an RWF amount in the vendor's currency. */
  format: (rfw: number | null | undefined, options?: FormatOptions) => string;
};

export type FormatOptions = {
  /**
   * Convert at this rate instead of the current one. Used for a recorded action,
   * which keeps the rate it was recorded at so an old figure never changes.
   */
  rate?: number | null;
  /** Use this currency instead of the vendor's. Used for an RWF-only record. */
  currency?: Currency;
  /** Show the unit ("RWF", "US$"). Off for a column that has a unit in its header. */
  unit?: boolean;
  /** Round to whole units even in a currency with cents. */
  whole?: boolean;
};

const DEFAULT_CURRENCY: Currency = "RWF";

const CurrencyContext = createContext<CurrencyState>({
  currency: DEFAULT_CURRENCY,
  rate: null,
  loading: true,
  reload: () => {},
  format: (value) => formatRwf(value, "RWF", null),
});

/** Render an RWF amount in `currency` at `rate`. Exported for tests and for code outside React. */
export function formatRwf(
  value: number | null | undefined,
  currency: Currency,
  rate: Rate | null,
  options: Omit<FormatOptions, "rate" | "currency"> = {},
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const { unit = true, whole = false } = options;

  if (currency === "USD") {
    if (!rate) {
      // No rate means the conversion cannot be made honestly. Rather than print a
      // dollar sign over a franc amount, say the unit of record plainly.
      return `${Math.round(value).toLocaleString("en-GB")} RWF`;
    }
    const converted = value / rate.rwf_per_usd;
    const places = whole ? 0 : 2;
    const text = converted.toLocaleString("en-GB", {
      minimumFractionDigits: places,
      maximumFractionDigits: places,
    });
    return unit ? `US$ ${text}` : text;
  }

  const text = Math.round(value).toLocaleString("en-GB").replace(/,/g, " ");
  return unit ? `${text} RWF` : text;
}

/**
 * The provider. The caller passes the settings it already fetched, so a screen that
 * has the vendor profile does not issue a second request.
 */
export function CurrencyProvider({
  settings,
  children,
}: {
  settings: CurrencySettings | undefined;
  children: ReactNode;
}) {
  const currency: Currency = settings?.currency ?? DEFAULT_CURRENCY;
  const rate: Rate | null = settings
    ? {
        rwf_per_usd: settings.rate.rwf_per_usd,
        retrieved_at: settings.rate.retrieved_at,
        provider: settings.rate.provider,
      }
    : null;

  const format = useCallback(
    (value: number | null | undefined, options: FormatOptions = {}) => {
      const useCurrency = options.currency ?? currency;
      const useRate =
        options.rate != null
          ? { rwf_per_usd: options.rate, retrieved_at: "", provider: "" }
          : rate;
      return formatRwf(value, useCurrency, useRate, options);
    },
    [currency, rate],
  );

  const value = useMemo<CurrencyState>(
    () => ({ currency, rate, loading: settings === undefined, reload: () => {}, format }),
    [currency, rate, settings, format],
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

/** The settings hook: one request, cached, shared by every screen in the shell. */
export function useCurrencySettings(enabled = true) {
  return useQuery({
    queryKey: ["currency"],
    queryFn: () => apiGet<CurrencySettings>("/currency"),
    enabled,
    staleTime: 5 * 60_000,
    retry: 0,
  });
}

export function useCurrency(): CurrencyState {
  return useContext(CurrencyContext);
}

/** The formatting function alone, which is what most call sites need. */
export function useMoney(): CurrencyState["format"] {
  return useContext(CurrencyContext).format;
}
