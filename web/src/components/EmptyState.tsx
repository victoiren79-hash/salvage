import type { ReactNode } from "react";

type EmptyStateProps = {
  icon: ReactNode;
  title: string;
  body: string;
  action?: ReactNode;
};

export function EmptyState({ icon, title, body, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-card bg-card px-6 py-10 text-center">
      <div className="text-ink-muted" aria-hidden="true">
        {icon}
      </div>
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      <p className="max-w-64 text-sm text-ink-muted">{body}</p>
      {action}
    </div>
  );
}
