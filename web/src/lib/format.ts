/** Formatting helpers. Every number on screen comes from API data; these only format it. */

export function money(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${Math.round(value).toLocaleString("en-GB").replace(/,/g, " ")} RWF`;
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

export const STAGE_LABEL: Record<string, string> = {
  fresh: "Fresh",
  deteriorating: "Deteriorating",
  severe: "Severely deteriorated",
};

export const STAGE_NOTE: Record<string, string> = {
  fresh: "Firm, even colour, no soft spots visible.",
  deteriorating: "Soft spots or wrinkled skin visible.",
  severe: "Clearly spoiled: discoloured, collapsed or mouldy.",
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
