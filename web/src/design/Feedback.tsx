/**
 * Feedback: loading, empty, error, and inline notices.
 *
 * Four rules the old components broke:
 *
 * 1. A skeleton is shaped like the content it stands in for, so nothing reflows
 *    when the data lands. `SkeletonText` takes a line count and a width pattern;
 *    `SkeletonLedger` matches the stock table; the scan pane has its own.
 * 2. An error names the cause in the vendor's terms and offers the one action that
 *    could help. It is a region with `role="alert"`, not a red sentence.
 * 3. An empty state says what would put something here, and links to it.
 * 4. A notice carries an icon, a heading and a body — never a bare colour block.
 *
 * Everything here renders real text. Nothing communicates by colour alone.
 */

import type { ReactNode } from "react";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";

/* ── loading ───────────────────────────────────────────────────────────────── */

export function SkeletonLine({ width = "100%", className = "" }: { width?: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`block h-[0.7em] animate-pulse rounded-xs bg-sunk ${className}`}
      style={{ width }}
    />
  );
}

/** A block of placeholder lines with a ragged right edge, like the prose it replaces. */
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

/**
 * The stock ledger's placeholder: the same row height and column rhythm as the
 * real table, so the page does not jump when the list arrives.
 */
export function SkeletonLedger({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="divide-y divide-rule">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-4 py-4">
          <div className="h-11 w-11 shrink-0 animate-pulse rounded-xs bg-sunk" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <SkeletonLine width="38%" />
            <SkeletonLine width="62%" />
          </div>
          <SkeletonLine width="4.5rem" className="hidden sm:block" />
          <SkeletonLine width="5rem" />
        </div>
      ))}
    </div>
  );
}

/** A labelled loading region. The label is announced; the shapes are not. */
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
  /**
   * The heading level for the title. A section inside a page is an `h2`; a whole
   * screen that has no other heading — the 404 — must be an `h1`, or the page has
   * no level-one heading at all and a screen reader sees a document with no title.
   */
  as?: "h1" | "h2";
}) {
  const Heading = as;
  return (
    <div className="flex flex-col items-start gap-3 border border-dashed border-rule-strong bg-transparent px-5 py-8 sm:px-7">
      <span className="flex h-10 w-10 items-center justify-center rounded-xs border border-rule bg-surface text-ink-2">
        <Icon name={icon} size={20} />
      </span>
      <div className="max-w-[44ch]">
        <Heading className="font-display text-[1.1875rem] leading-tight font-semibold text-ink">
          {title}
        </Heading>
        <p className="mt-1 text-[0.875rem] leading-relaxed text-ink-2">{body}</p>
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
    <div
      role="alert"
      className="flex flex-col items-start gap-3 border border-brick/30 border-l-2 border-l-brick bg-brick-tint/45 px-5 py-5"
    >
      <div className="flex items-start gap-2.5">
        <Icon name="alert" size={18} className="mt-[1px] text-brick-ink" />
        <div className="min-w-0">
          <h2 className="text-[0.9375rem] font-semibold text-ink">{title}</h2>
          <p className="mt-1 text-[0.875rem] leading-relaxed text-ink-2">{message}</p>
          {detail ? <p className="mt-1.5 text-[0.75rem] leading-relaxed text-ink-3">{detail}</p> : null}
        </div>
      </div>
      {onRetry ? (
        <Button variant="secondary" onClick={onRetry} className="ml-[1.75rem]">
          {retryLabel}
        </Button>
      ) : (
        action ? <div className="ml-[1.75rem]">{action}</div> : null
      )}
    </div>
  );
}

/* ── inline notices ───────────────────────────────────────────────────────── */

/**
 * A notice inside a screen: a heading, a body, and an optional action. The tone
 * changes the rule and the glyph, never the text colour of the body, so the
 * message stays readable at every level of severity.
 */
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
    neutral: "border-rule bg-surface",
    caution: "border-amber/45 bg-amber-tint/70",
    serious: "border-brick/35 bg-brick-tint/60",
    positive: "border-brand/30 bg-brand-tint/70",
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
    positive: "text-brand",
  } as const;
  const fallbackIcon: IconName = glyphs[tone];
  return (
    <div className={`flex items-start gap-2.5 rounded-xs border px-3.5 py-3 ${tones[tone]} ${className}`}>
      <Icon name={icon ?? fallbackIcon} size={17} className={`mt-[2px] ${glyphTone[tone]}`} />
      <div className="min-w-0 flex-1">
        {title ? <p className="text-[0.875rem] font-semibold text-ink">{title}</p> : null}
        <div className={`text-[0.8125rem] leading-relaxed text-ink-2 ${title ? "mt-0.5" : ""}`}>
          {children}
        </div>
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  );
}

/**
 * A "sample data" or "simulated" marker. A small ruled tag, not a coloured pill.
 */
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
    neutral: "border-rule text-ink-3",
    caution: "border-amber/50 text-amber-ink",
  } as const;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-xs border px-1.5 py-[2px] text-[0.6875rem] font-semibold tracking-[0.06em] uppercase ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
