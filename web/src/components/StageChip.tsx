import type { Stage } from "../api/types";

const STYLES: Record<Stage, { label: string; chip: string; icon: string }> = {
  fresh: { label: "Fresh", chip: "bg-brand/10 text-brand-deep", icon: "leaf" },
  deteriorating: { label: "Deteriorating", chip: "bg-amber/25 text-amber-deep", icon: "warning" },
  severe: { label: "Severely deteriorated", chip: "bg-tomato/15 text-tomato-deep", icon: "alert" },
};

function Icon({ kind }: { kind: string }) {
  const common = { viewBox: "0 0 24 24", className: "h-4 w-4", "aria-hidden": true, focusable: false } as const;
  if (kind === "leaf") {
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
        <path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z" />
        <path d="M5 19 15 9" />
      </svg>
    );
  }
  if (kind === "warning") {
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
        <path d="M12 4 3 20h18z" />
        <path d="M12 10v5" strokeLinecap="round" />
        <circle cx="12" cy="17.4" r="0.6" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg {...common} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6" />
      <circle cx="12" cy="16.6" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function StageChip({ stage, muted = false }: { stage: Stage; muted?: boolean }) {
  const style = STYLES[stage];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
        muted ? "bg-card text-ink-muted" : style.chip
      }`}
    >
      <Icon kind={muted ? "alert" : style.icon} />
      {muted ? "Handled" : style.label}
    </span>
  );
}
