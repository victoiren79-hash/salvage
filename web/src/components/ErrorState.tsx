import type { ReactNode } from "react";

type ErrorStateProps = {
  title?: string;
  message: string;
  onRetry?: () => void;
  action?: ReactNode;
};

export function ErrorState({ title = "Something went wrong", message, onRetry, action }: ErrorStateProps) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-card border border-line bg-paper px-6 py-8 text-center">
      <svg viewBox="0 0 24 24" className="h-9 w-9 text-tomato-deep" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M12 7.5v5.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <circle cx="12" cy="16.5" r="0.75" fill="currentColor" />
      </svg>
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      <p className="max-w-64 text-sm text-ink-muted">{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-tap rounded-control bg-brand px-4 text-sm font-semibold text-white"
        >
          Try again
        </button>
      ) : (
        action
      )}
    </div>
  );
}
