import type { Option, Strategy } from "../api/types";
import { useMoney } from "../lib/currency";
import { Icon, type IconName } from "../design/Icon";
import { Figure } from "../design/Type";
import { localizeRwf } from "../lib/format";

const STRATEGY_GLYPH: Record<Strategy, IconName> = {
  full_price: "tag",
  discount_10: "tag",
  discount_20: "tag",
  discount_30: "tag",
  processor: "factory",
  feed: "feed",
  compost: "compost",
};

/**
 * One alternative, as a comparison row. The value lines up down a single column,
 * so the vendor can compare figures without reading every sentence. An option
 * that is not allowed stays visible with its reason: the rule is information.
 */
export function OptionRow({
  option,
  topValue,
  onChoose,
}: {
  option: Option;
  topValue: number;
  onChoose?: (strategy: Option["strategy"]) => void;
}) {
  const money = useMoney();
  const gap = option.allowed ? topValue - option.net_value : null;

  if (!option.allowed) {
    return (
      <li className="py-2">
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 text-[0.9375rem]">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center border border-rule-strong bg-sunk/50 text-ink-3">
              <Icon name={STRATEGY_GLYPH[option.strategy]} size={15} strokeWidth={1.9} />
            </span>
            <span className="min-w-0 flex-1 break-words text-ink-3">{option.label}</span>
            <span className="flex shrink-0 items-center gap-1 text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-ink-3">
              Why not?
              <Icon name="chevron-down" size={13} strokeWidth={2} className="transition-transform group-open:rotate-180" />
            </span>
          </summary>
          <p className="mt-1 max-w-[60ch] pl-11 text-[0.8125rem] leading-relaxed text-ink-3">
            {option.reason ?? "Not available for this batch."}
          </p>
        </details>
      </li>
    );
  }

  return (
    <li className="flex items-center gap-3 py-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center border border-rule-strong text-ink-2">
        <Icon name={STRATEGY_GLYPH[option.strategy]} size={15} strokeWidth={1.9} />
      </span>

      <div className="min-w-0 flex-1">
        <p className="break-words text-[0.9375rem] font-semibold text-ink">{option.label}</p>
        {gap !== null && gap > 0 ? (
          <p className="text-[0.75rem] text-ink-3">
            <span className="tabular">{money(gap)}</span> less
          </p>
        ) : option.reason ? (
          <p className="text-[0.75rem] text-amber-ink">{localizeRwf(option.reason, money)}</p>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <span className="figure tabular text-[1.125rem] font-medium text-ink">{money(option.net_value)}</span>
        {onChoose ? (
          <button
            type="button"
            onClick={() => onChoose(option.strategy)}
            className="min-h-11 border border-ink px-3 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-ink transition-colors hover:bg-ink hover:text-paper"
          >
            Choose
          </button>
        ) : null}
      </div>
    </li>
  );
}

/**
 * What waiting costs: today, tomorrow, in two days, then the one sentence that
 * matters. Three figures a vendor can compare at a glance, not a chart.
 */
export function WaitingCost({
  today,
  wait1d,
  wait2d,
  tomorrowChange,
}: {
  today: number;
  wait1d: number;
  wait2d: number;
  tomorrowChange?: string | null;
}) {
  const money = useMoney();
  const loss = Math.max(0, today - wait1d);
  const rows = [
    { label: "Today", value: today },
    { label: "Tomorrow", value: wait1d },
    { label: "In two days", value: wait2d },
  ];
  return (
    <section aria-labelledby="waiting-heading" className="border-y border-rule bg-surface px-5 py-4">
      <h2 id="waiting-heading" className="font-display text-[1.5rem] leading-none text-ink">
        What if you wait?
      </h2>
      <ul className="mt-3 grid grid-cols-3 divide-x divide-rule border-y border-rule">
        {rows.map((row, index) => (
          <li key={row.label} className={index === 0 ? "pr-3 py-2" : "px-3 py-2 last:pr-0"}>
            <span className="block text-[0.6875rem] font-semibold uppercase tracking-[0.1em] text-ink-3">
              {row.label}
            </span>
            <Figure size="sm" tone={index === 0 ? "ink" : "muted"} className="mt-0.5 block">
              {money(row.value)}
            </Figure>
          </li>
        ))}
      </ul>
      {loss > 0 ? (
        <p className="mt-3 text-[0.875rem] leading-relaxed text-ink-2">
          Waiting one day costs about{" "}
          <span className="tabular font-semibold text-tomato-ink">{money(loss)}</span>.
        </p>
      ) : (
        <p className="mt-3 text-[0.875rem] leading-relaxed text-ink-2">
          Waiting a day does not lower what this batch is expected to bring.
        </p>
      )}
      {tomorrowChange ? (
        <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-ink-3">
          Tomorrow the best move would be {tomorrowChange}.
        </p>
      ) : null}
    </section>
  );
}
