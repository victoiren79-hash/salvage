/** Formatting helpers. Every number on screen comes from API data; these only format it. */

export function money(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${Math.round(value).toLocaleString("en-GB").replace(/,/g, " ")} RWF`;
}

/**
 * Convert RWF amounts embedded in engine-authored prose.
 *
 * The engine writes its explanation in the unit of record, which is right for the
 * record and wrong for a vendor reading dollars: the screen converted every figure
 * around the sentence but left the sentence itself in RWF. This rewrites only the
 * `1 270 RWF` spans, through the same formatter as every other figure, so one
 * sentence cannot become the place a second currency appears. A line-height thin
 * space (U+202F) is included because that is how the engine groups thousands.
 */
export function localizeRwf(
  text: string,
  format: (value: number) => string,
): string {
  return text.replace(/(\d[\d\s\u00a0\u202f.,]*?)\s*RWF/g, (match, digits: string) => {
    const numeric = digits.replace(/[\s\u00a0\u202f]/g, "").replace(/,/g, "");
    const value = Number(numeric);
    return Number.isFinite(value) ? format(value) : match;
  });
}

export function moneyShort(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return Math.round(value).toLocaleString("en-GB").replace(/,/g, " ");
}

export function kg(value: number): string {
  return `${value.toLocaleString("en-GB", { maximumFractionDigits: 1 })} kg`;
}

export function percent(value: number, digits = 0): string {
  return `${value.toFixed(digits)}%`;
}

export function signedPercent(value: number, digits = 0): string {
  const sign = value >= 0 ? "+" : "";
  return `${sign}${value.toFixed(digits)}%`;
}

export const PRODUCE_LABEL: Record<string, string> = {
  tomato: "Tomato",
  apple: "Apple",
  banana: "Banana",
  strawberry: "Strawberry",
  avocado: "Avocado",
};

/** Lower-case produce name for a sentence; falls back to "produce" when unknown. */
export function produceName(produce: string | null | undefined): string {
  return produce && PRODUCE_LABEL[produce] ? PRODUCE_LABEL[produce].toLowerCase() : "produce";
}

export const STAGE_LABEL: Record<string, string> = {
  fresh: "Fresh",
  deteriorating: "Deteriorating",
  severe: "Severely deteriorated",
};

export const STRATEGY_ICON: Record<string, string> = {
  full_price: "tag",
  discount_10: "discount",
  discount_20: "discount",
  discount_30: "discount",
  processor: "factory",
  feed: "feed",
  compost: "leaf",
};
