type ConfidenceBarProps = {
  value: number;
  label?: string;
  caution?: boolean;
};

/** A confidence bar plus its text: never colour alone. */
export function ConfidenceBar({ value, label = "Confidence", caution = false }: ConfidenceBarProps) {
  const pct = Math.round(value * 100);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between text-xs">
        <span className="font-medium text-ink-muted">{label}</span>
        <span className={`tabular font-semibold ${caution ? "text-amber-deep" : "text-ink"}`}>{pct}%</span>
      </div>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-card"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div
          className={`h-full rounded-full ${caution ? "bg-amber" : "bg-brand"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
