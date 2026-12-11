import { Link } from "react-router";
import { EmptyState } from "../components/EmptyState";

export function NotFoundPage() {
  return (
    <EmptyState
      icon={
        <svg viewBox="0 0 24 24" className="h-10 w-10" aria-hidden="true" focusable="false">
          <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
          <line x1="16.5" y1="16.5" x2="21" y2="21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <line x1="8.5" y1="11" x2="13.5" y2="11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      }
      title="Page not found"
      body="That link does not exist."
      action={
        <Link
          to="/scan"
          className="inline-flex min-h-tap items-center rounded-control bg-brand px-4 font-medium text-white"
        >
          Go to Scan
        </Link>
      }
    />
  );
}
