/**
 * Feedback: loading, empty, error, and inline notices.
 *
 * Glass cards, soft tints, one clear action. Nothing communicates by colour
 * alone.
 */

import type { ReactNode } from "react";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";

/* ── loading ───────────────────────────────────────────────────────────────── */

export function SkeletonLine({ width = "100%", className = "" }: { width?: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`block h-[0.7em] animate-pulse rounded-full bg-white/[0.07] ${className}`}
      style={{ width }}
    />
  );
}

export function SkeletonText({ lines = 3, className = "" }: { lines?: number; className?: string }) {
  const widths = ["100%", "97%", "92%", "99%", "88%", "95%"];
  return (
    <div className={`flex flex-col gap-2 ${className}`} aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <SkeletonLine key={index} width={widths[index % widths.length]} />
      ))}
    </div>
  );
}

export function SkeletonLedger({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col gap-2">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-4 rounded-[18px] bg-white/[0.025] px-4 py-4">
          <div className="h-14 w-14 shrink-0 animate-pulse rounded-[15px] bg-white/[0.07]" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <SkeletonLine width="38%" />
            <SkeletonLine width="62%" />
          </div>
          <SkeletonLine width="4.5rem" />
        </div>
      ))}
    </div>
  );
}

export function Loading({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      {children ?? (
        <>
          <SkeletonLine width="40%" />
          <SkeletonLine width="100%" />
          <SkeletonLine width="88%" />
        </>
      )}
    </div>
  );
}

/* ── empty ────────────────────────────────────────────────────────────────── */

export function EmptyState({
  icon,
  title,
  body,
  action,
  as = "h2",
}: {
  icon: IconName;
  title: ReactNode;
  body: ReactNode;
  action?: ReactNode;
  as?: "h1" | "h2";
}) {
  const Heading = as;
  return (
    <div className="card flex flex-col items-center gap-4 px-6 py-14 text-center">
      <span
        aria-hidden="true"
        className="flex h-16 w-16 items-center justify-center rounded-[20px] border border-brand/20 bg-[linear-gradient(150deg,rgba(240,180,92,0.18),rgba(240,180,92,0.04))] text-brand shadow-[0_0_34px_-10px_rgba(240,180,92,0.45)]"
      >
        <Icon name={icon} size={28} strokeWidth={1.7} />
      </span>
      <div className="max-w-[38ch]">
        <Heading className="font-display text-[1.6rem] leading-tight font-medium text-ink">{title}</Heading>
        <p className="mt-2 text-[0.875rem] leading-relaxed text-ink-2">{body}</p>
      </div>
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}

/* ── error ────────────────────────────────────────────────────────────────── */

export function ErrorState({
  title = "That did not work",
  message,
  detail,
  onRetry,
  retryLabel = "Try again",
  action,
}: {
  title?: ReactNode;
  message: ReactNode;
  detail?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  action?: ReactNode;
}) {
  return (
    <div role="alert" className="card flex flex-col items-start gap-4 p-6">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brick/12 text-brick-ink">
          <Icon name="alert" size={18} strokeWidth={2} />
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-[1.3rem] leading-tight font-medium text-ink">{title}</h2>
          <p className="mt-1 text-[0.875rem] leading-relaxed text-ink-2">{message}</p>
          {detail ? <p className="mt-1.5 text-[0.75rem] leading-relaxed text-ink-3">{detail}</p> : null}
        </div>
      </div>
      {onRetry ? (
        <Button variant="secondary" size="sm" onClick={onRetry} className="ml-12">
          {retryLabel}
        </Button>
      ) : (
        action ? <div className="ml-12">{action}</div> : null
      )}
    </div>
  );
}

/* ── inline notices ───────────────────────────────────────────────────────── */

export function Notice({
  tone = "neutral",
  icon,
  title,
  children,
  action,
  className = "",
}: {
  tone?: "neutral" | "caution" | "serious" | "positive";
  icon?: IconName;
  title?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const tones = {
    neutral: "bg-white/[0.04] border-white/10",
    caution: "bg-amber/10 border-amber/20",
    serious: "bg-brick/10 border-brick/20",
    positive: "bg-leaf/10 border-leaf/20",
  } as const;
  const glyphs = {
    neutral: "info",
    caution: "warning",
    serious: "alert",
    positive: "check",
  } as const;
  const glyphTone = {
    neutral: "text-ink-3",
    caution: "text-amber-ink",
    serious: "text-brick-ink",
    positive: "text-leaf-ink",
  } as const;
  const fallbackIcon: IconName = glyphs[tone];
  return (
    <div className={`flex items-start gap-2.5 rounded-[18px] border px-4 py-3.5 ${tones[tone]} ${className}`}>
      <Icon name={icon ?? fallbackIcon} size={17} strokeWidth={2} className={`mt-[2px] ${glyphTone[tone]}`} />
      <div className="min-w-0 flex-1">
        {title ? <p className="text-[0.875rem] font-semibold text-ink">{title}</p> : null}
        <div className={`text-[0.8125rem] leading-relaxed text-ink-2 ${title ? "mt-0.5" : ""}`}>{children}</div>
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  );
}

/** A quiet metadata pill: "Sample", "Estimated", "AI". */
export function Tag({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: "neutral" | "caution";
  className?: string;
}) {
  const tones = {
    neutral: "bg-white/[0.06] text-ink-3",
    caution: "bg-amber/12 text-amber-ink",
  } as const;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-[0.6875rem] font-semibold ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
