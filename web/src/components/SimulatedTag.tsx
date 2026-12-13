/**
 * The honesty tag: every aggregate number carries it.
 *
 * A ruled, uppercase micro-label rather than a coloured pill with a dot. It has to
 * be legible at 11px and instantly recognisable, because its whole job is to stop a
 * reader mistaking a seeded simulation for a measurement — and it appears a dozen
 * times on the Impact screen, so it must not shout.
 */
export function SimulatedTag({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-xs border border-amber/50 bg-amber-tint/70 px-1.5 py-[2px] text-[0.6875rem] font-semibold tracking-[0.07em] uppercase text-amber-ink ${className}`}
    >
      <span aria-hidden="true" className="h-1 w-1 rounded-full bg-amber" />
      Simulated
    </span>
  );
}
