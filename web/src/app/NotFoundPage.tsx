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
            className="inline-flex min-h-14 items-center gap-2 rounded-[16px] bg-[linear-gradient(140deg,#F8CD80,#E29A3F)] px-5 text-[0.9375rem] font-semibold text-on-brand shadow-[0_14px_30px_-12px_rgba(240,180,92,0.55)] transition-transform hover:-translate-y-px"
          >
            <Icon name="scan" size={18} />
            Go to Scan
          </Link>
        }
      />
    </div>
  );
}
