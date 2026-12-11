import type { Option } from "../api/types";
import { money } from "../lib/format";

export function OptionCard({ option, onChoose }: { option: Option; onChoose?: (strategy: Option["strategy"]) => void }) {
  if (!option.allowed) {
    return (
      <details className="rounded-card border border-line bg-paper px-4 py-3">
        <summary className="flex min-h-tap cursor-pointer list-none items-center justify-between gap-3 text-sm">
          <span className="font-medium text-ink-muted">{option.label}</span>
          <span className="text-xs text-ink-muted">Why not?</span>
        </summary>
        <p className="mt-2 text-sm text-ink-muted">{option.reason ?? "Not available for this batch."}</p>
      </details>
    );
  }
  return (
    <div className="flex items-center justify-between gap-3 rounded-card bg-card px-4 py-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-ink">{option.label}</p>
        {option.reason ? <p className="mt-0.5 text-xs text-amber-deep">{option.reason}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="tabular text-sm font-semibold text-ink">{money(option.net_value)}</span>
        {onChoose ? (
          <button
            type="button"
            onClick={() => onChoose(option.strategy)}
            className="min-h-tap rounded-control border border-line bg-paper px-3 text-xs font-semibold text-brand-deep"
          >
            Choose
          </button>
        ) : null}
      </div>
    </div>
  );
}
