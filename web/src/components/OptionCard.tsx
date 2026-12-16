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
 * One alternative, as a comparison row rather than a card.
 *
 * The old card put the label, the value and a "Choose" button in one rounded box
 * with the same weight as the recommendation itself, so the screen read as five
 * equally good options. A row on a ruled list — glyph, label, what it is worth,
 * and the action — lets the eye compare the figures down a single column.
 *
 * A disallowed option stays on the list with its reason, because "the feed buyer
 * will not take fresh produce" is information, not an absence: a vendor who never
 * sees the option cannot learn the rule.
 */
export function OptionRow({
  option,
  topValue,
  onChoose,
}: {
  option: Option;
  /** The recommended option's value, so the gap is visible without arithmetic. */
  topValue: number;
  onChoose?: (strategy: Option["strategy"]) => void;
}) {
  const money = useMoney();
  const gap = option.allowed ? topValue - option.net_value : null;

  if (!option.allowed) {
    return (
      <li className="py-2">
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 text-[0.875rem]">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xs border border-rule text-ink-3">
              <Icon name={STRATEGY_GLYPH[option.strategy]} size={14} />
            </span>
            <span className="min-w-0 flex-1 break-words text-ink-3">{option.label}</span>
            <span className="flex shrink-0 items-center gap-1 text-[0.75rem] text-ink-3">
              Why not?
              <Icon
                name="chevron-down"
                size={13}
                className="transition-transform group-open:rotate-180"
              />
            </span>
          </summary>
          <p className="mt-1 max-w-[60ch] pl-10 text-[0.8125rem] leading-relaxed text-ink-3">
            {option.reason ?? "Not available for this batch."}
          </p>
        </details>
      </li>
    );
  }

  return (
    <li className="flex items-center gap-3 py-2.5">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xs border border-rule bg-surface text-ink-2">
        <Icon name={STRATEGY_GLYPH[option.strategy]} size={14} />
      </span>

      <div className="min-w-0 flex-1">
        <p className="break-words text-[0.875rem] leading-snug font-medium text-ink">{option.label}</p>
        {gap !== null && gap > 0 ? (
          <p className="text-[0.75rem] text-ink-3">
            <span className="tabular">{money(gap)}</span> less than the recommendation
          </p>
        ) : option.reason ? (
          <p className="text-[0.75rem] text-amber-ink">{localizeRwf(option.reason, money)}</p>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-3">
        <span className="tabular text-[0.9375rem] font-medium text-ink">
          {money(option.net_value)}
        </span>
        {onChoose ? (
          <button
            type="button"
            onClick={() => onChoose(option.strategy)}
            className="min-h-11 rounded-xs border border-rule-strong bg-surface px-3 text-[0.75rem] font-medium text-ink transition-colors hover:border-ink hover:bg-sunk/60"
          >
            Choose
          </button>
        ) : null}
      </div>
    </li>
  );
}

/**
 * What waiting costs, as the second question on the decision page: today,
 * tomorrow, and the difference.
 *
 * The old strip drew bars whose heights encoded the values and then printed the
 * same values beside them, so the bars added nothing while their three colours
 * competed with the status palette. A vendor needs the arithmetic — today,
 * tomorrow, in two days — and one sentence naming the loss. The heading is
 * "What if you wait?" because that is the question being answered, not a
 * description of the panel.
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
  /** The move that becomes best tomorrow, when it is not today's. */
  tomorrowChange?: string | null;
}) {
  const money = useMoney();
  const loss = Math.max(0, today - wait1d);
  const rows = [
    { label: "Today", value: today, current: true },
    { label: "Tomorrow", value: wait1d, current: false },
    { label: "In two days", value: wait2d, current: false },
  ];
  return (
    <section aria-labelledby="waiting-heading" className="flex flex-col gap-2">
      <h2 id="waiting-heading" className="eyebrow border-b border-rule pb-2 text-ink-2">
        What if you wait?
      </h2>
      <ul className="divide-y divide-rule">
        {rows.map((row) => (
          <li key={row.label} className="flex items-baseline justify-between gap-3 py-1.5">
            <span
              className={`text-[0.8125rem] ${row.current ? "font-medium text-ink" : "text-ink-2"}`}
            >
              {row.label}
            </span>
            <Figure size="sm" tone={row.current ? "ink" : "muted"}>
              {money(row.value)}
            </Figure>
          </li>
        ))}
      </ul>
      {loss > 0 ? (
        <p className="text-[0.8125rem] leading-relaxed text-ink-2">
          Waiting one day costs about{" "}
          <span className="tabular font-semibold text-brick-ink">{money(loss)}</span>.
        </p>
      ) : (
        <p className="text-[0.8125rem] leading-relaxed text-ink-2">
          Waiting a day does not lower what this batch is expected to bring.
        </p>
      )}
      {tomorrowChange ? (
        <p className="text-[0.8125rem] leading-relaxed text-ink-2">
          Tomorrow the best move would be {tomorrowChange}.
        </p>
      ) : null}
    </section>
  );
}
