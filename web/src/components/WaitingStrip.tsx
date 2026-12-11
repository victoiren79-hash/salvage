import type { CostOfWaiting } from "../api/types";
import { money } from "../lib/format";

/** Three values, today / +1 / +2 days, drawn as bars. The loss is stated in words too. */
export function WaitingStrip({ waiting }: { waiting: CostOfWaiting }) {
  const values = [waiting.today, waiting.wait_1d, waiting.wait_2d];
  const max = Math.max(...values, 1);
  const loss = Math.max(0, waiting.today - waiting.wait_1d);
  return (
    <section aria-labelledby="waiting-heading" className="rounded-card border border-line bg-paper p-4">
      <h2 id="waiting-heading" className="text-sm font-semibold text-ink">
        What waiting costs
      </h2>
      <div className="mt-3 grid grid-cols-3 items-end gap-3">
        {(["Today", "+1 day", "+2 days"] as const).map((label, index) => (
          <div key={label} className="flex flex-col items-center gap-1">
            <div
              className={`w-full rounded-t-md ${index === 0 ? "bg-brand" : index === 1 ? "bg-amber" : "bg-tomato"}`}
              style={{ height: `${Math.max(8, Math.round((values[index] / max) * 72))}px` }}
              aria-hidden="true"
            />
            <span className="text-[11px] text-ink-muted">{label}</span>
            <span className="tabular text-xs font-semibold text-ink">{money(values[index])}</span>
          </div>
        ))}
      </div>
      {loss > 0 ? (
        <p className="mt-3 text-xs text-ink-muted">
          Waiting one day costs about <span className="tabular font-semibold text-tomato-deep">{money(loss)}</span>.
        </p>
      ) : (
        <p className="mt-3 text-xs text-ink-muted">Waiting does not change the best move for this batch.</p>
      )}
    </section>
  );
}
