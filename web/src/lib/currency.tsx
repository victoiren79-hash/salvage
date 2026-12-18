/**
 * Money, formatted one way.
 *
 * **RWF is the unit of record; USD is a conversion of it.** Every stored amount is
 * in francs. The top-bar switch changes how amounts are shown, never what is
 * stored: USD figures are derived at the dated, published rate the server sends
 * with `GET /currency`.
 *
 * The display choice is a browser preference, kept in localStorage so it survives
 * a reload without writing to the shared stall's account. The server's own
 * `currency` setting is the starting point when this browser has no preference.
 *
 * Every figure goes through `formatRwf`, so two screens cannot disagree about an
 * amount. A recorded action can pass the rate it was recorded under, so history
 * does not move when the rate file does.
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

/** The browser-level display preference, not the stall's account setting. */
export const DISPLAY_CURRENCY_KEY = "salvage.display.currency";

export function readDisplayCurrency(): Currency | null {
  try {
    const value = window.localStorage.getItem(DISPLAY_CURRENCY_KEY);
    return value === "RWF" || value === "USD" ? value : null;
  } catch {
    return null;
  }
}

export function rememberDisplayCurrency(currency: Currency): void {
  try {
    window.localStorage.setItem(DISPLAY_CURRENCY_KEY, currency);
  } catch {
    // A browser with storage disabled still gets the choice for this visit.
  }
}

const CurrencyContext = createContext<CurrencyState>({
  currency: DEFAULT_CURRENCY,
  rate: null,
  loading: true,
  format: (value) => formatRwf(value, "RWF", null),
});

/** Render an RWF amount in `currency` at `rate`. Exported for reuse across the app. */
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
  currency: chosen,
  children,
}: {
  settings: CurrencySettings | undefined;
  /** The browser's display choice, when it has one. */
  currency?: Currency;
  children: ReactNode;
}) {
  const currency: Currency = chosen ?? settings?.currency ?? DEFAULT_CURRENCY;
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
    () => ({ currency, rate, loading: settings === undefined, format }),
    [currency, rate, settings, format],
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

/** The formatting function alone, which is what every call site needs. */
export function useMoney(): CurrencyState["format"] {
  return useContext(CurrencyContext).format;
}

/** The display currency and rate, for screens with an amount input. */
export function useCurrency(): CurrencyState {
  return useContext(CurrencyContext);
}

/** The rate and choice, for the shell's currency switch. One cached request. */
export function useCurrencySettings(enabled = true) {
  return useQuery({
    queryKey: ["currency"],
    queryFn: () => apiGet<CurrencySettings>("/currency"),
    enabled,
    staleTime: 5 * 60_000,
    retry: 0,
  });
}
