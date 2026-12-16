import { Link } from "react-router";
import { Icon } from "../design/Icon";
import { EmptyState } from "../design/Feedback";

/**
 * A path that does not exist. The screen is a dead end, so it says what happened in
 * the vendor's terms and offers exactly one way out.
 */
export function NotFoundPage() {
  return (
    <div className="flex flex-col gap-4 py-4">
      <EmptyState
        as="h1"
        icon="info"
        title="Page not found"
        body="That link does not exist. It may have been mistyped, or the page may have moved."
        action={
          <Link
            to="/scan"
            className="inline-flex min-h-14 items-center gap-2 border border-brand bg-brand px-5 text-[0.8125rem] font-semibold uppercase tracking-[0.06em] text-on-brand transition-colors hover:bg-brand-bright"
          >
            <Icon name="scan" size={18} />
            Go to Scan
          </Link>
        }
      />
    </div>
  );
}
