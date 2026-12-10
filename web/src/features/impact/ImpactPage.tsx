import { EmptyState } from "../../components/EmptyState";

export function ImpactPage() {
  return (
    <section aria-labelledby="impact-heading" className="flex flex-col gap-4">
      <h1 id="impact-heading" className="text-xl font-bold text-ink">
        Impact
      </h1>
      <EmptyState
        icon={
          <svg viewBox="0 0 24 24" className="h-10 w-10" aria-hidden="true" focusable="false">
            <path d="M4 20h16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <path d="M6 16v-5M11 16V8M16 16v-8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        }
        title="No results yet"
        body="Simulated results appear here once the simulation has been run."
      />
    </section>
  );
}
