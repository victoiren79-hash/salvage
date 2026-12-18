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

const STRATEGY_TINT: Record<Strategy, string> = {
  full_price: "bg-leaf/12 text-leaf-ink",
  discount_10: "bg-amber/14 text-amber-ink",
  discount_20: "bg-amber/14 text-amber-ink",
  discount_30: "bg-amber/14 text-amber-ink",
  processor: "bg-tomato/14 text-tomato-ink",
  feed: "bg-amber/12 text-amber-ink",
  compost: "bg-white/[0.07] text-ink-2",
};

/**
 * One alternative, as a soft comparison row. The value lines up down a single
 * column, so the vendor can compare figures without reading every sentence.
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
      <li className="py-1">
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-[14px] px-2 text-[0.875rem] hover:bg-white/[0.035]">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-white/[0.05] text-ink-3">
              <Icon name={STRATEGY_GLYPH[option.strategy]} size={16} strokeWidth={2} />
            </span>
            <span className="min-w-0 flex-1 break-words text-ink-3">{option.label}</span>
            <span className="flex shrink-0 items-center gap-1 text-[0.75rem] font-medium text-ink-3">
              Why not?
              <Icon name="chevron-down" size={13} strokeWidth={2} className="transition-transform group-open:rotate-180" />
            </span>
          </summary>
          <p className="mt-1 max-w-[60ch] pl-12 pr-2 text-[0.75rem] leading-relaxed text-ink-3">
            {option.reason ?? "Not available for this batch."}
          </p>
        </details>
      </li>
    );
  }

  return (
    <li className="flex items-center gap-3 rounded-[14px] px-2 py-2.5 transition-colors hover:bg-white/[0.035]">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] ${STRATEGY_TINT[option.strategy]}`}>
        <Icon name={STRATEGY_GLYPH[option.strategy]} size={16} strokeWidth={2} />
      </span>

      <div className="min-w-0 flex-1">
        <p className="break-words text-[0.875rem] font-semibold text-ink">{option.label}</p>
        {typeof option.unit_price_rwf_per_kg === "number" ? (
          <p className="text-[0.75rem] text-ink-3">
            at <span className="tabular">{money(option.unit_price_rwf_per_kg)}</span>/kg
            {gap !== null && gap > 0 ? (
              <>
                {" · "}
                <span className="tabular">{money(gap)}</span> less
              </>
            ) : null}
          </p>
        ) : gap !== null && gap > 0 ? (
          <p className="text-[0.75rem] text-ink-3">
            <span className="tabular">{money(gap)}</span> less
          </p>
        ) : option.reason ? (
          <p className="text-[0.75rem] text-amber-ink">{localizeRwf(option.reason, money)}</p>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <span className="figure tabular text-[1.05rem] text-ink">{money(option.net_value)}</span>
        {onChoose ? (
          <button
            type="button"
            onClick={() => onChoose(option.strategy)}
            className="min-h-11 rounded-full border border-white/10 bg-white/[0.045] px-3 text-[0.75rem] font-semibold text-ink-2 transition-colors hover:border-white/20 hover:text-ink"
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
 * matters.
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
    <section aria-labelledby="waiting-heading" className="card p-5">
      <h2 id="waiting-heading" className="font-display text-[1.35rem] leading-tight text-ink">
        What if you wait?
      </h2>
      <ul className="mt-3 grid grid-cols-3 gap-2">
        {rows.map((row, index) => (
          <li
            key={row.label}
            className={`rounded-[14px] px-3 py-2.5 ${index === 0 ? "bg-white/[0.055]" : "bg-white/[0.03]"}`}
          >
            <span className="block text-[0.6875rem] font-medium text-ink-3">{row.label}</span>
            <Figure size="sm" tone={index === 0 ? "ink" : "muted"} className="mt-1 block">
              {money(row.value)}
            </Figure>
          </li>
        ))}
      </ul>
      {loss > 0 ? (
        <p className="mt-3 text-[0.8125rem] leading-relaxed text-ink-2">
          Waiting one day costs about{" "}
          <span className="tabular font-semibold text-brick-ink">{money(loss)}</span>.
        </p>
      ) : (
        <p className="mt-3 text-[0.8125rem] leading-relaxed text-ink-2">
          Waiting a day does not lower what this batch is expected to bring.
        </p>
      )}
      {tomorrowChange ? (
        <p className="mt-1 text-[0.75rem] leading-relaxed text-ink-3">
          Tomorrow the best move would be {tomorrowChange}.
        </p>
      ) : null}
    </section>
  );
}
