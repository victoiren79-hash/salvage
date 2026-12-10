import { EmptyState } from "../../components/EmptyState";

export function ScanPage() {
  return (
    <section aria-labelledby="scan-heading" className="flex flex-col gap-4">
      <h1 id="scan-heading" className="text-xl font-bold text-ink">
        Scan your tomatoes
      </h1>
      <EmptyState
        icon={
          <svg viewBox="0 0 24 24" className="h-10 w-10" aria-hidden="true" focusable="false">
            <path
              d="M4 7h3l2-2h6l2 2h3v12H4z"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="13" r="3.5" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
        }
        title="No photo yet"
        body="Take a photo or upload one of a single batch to see how fresh it is."
      />
      <p className="text-center text-xs text-ink-muted">
        This is a visual check, not a food-safety test.
      </p>
    </section>
  );
}
