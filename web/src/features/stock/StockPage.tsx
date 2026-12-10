import { Link } from "react-router";
import { EmptyState } from "../../components/EmptyState";

export function StockPage() {
  return (
    <section aria-labelledby="stock-heading" className="flex flex-col gap-4">
      <h1 id="stock-heading" className="text-xl font-bold text-ink">
        Stock
      </h1>
      <EmptyState
        icon={
          <svg viewBox="0 0 24 24" className="h-10 w-10" aria-hidden="true" focusable="false">
            <path
              d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5z"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
        }
        title="No batches yet"
        body="Scan your first batch to see what to do with it."
        action={
          <Link
            to="/scan"
            className="inline-flex min-h-tap items-center rounded-control bg-brand px-4 font-medium text-white"
          >
            Scan a batch
          </Link>
        }
      />
    </section>
  );
}
