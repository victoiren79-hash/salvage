/** The honesty tag: every aggregate number carries it. */
export function SimulatedTag({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border border-line bg-paper px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted ${className}`}
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber" />
      Simulated
    </span>
  );
}
