/**
 * Typography and surface primitives.
 *
 * Fraunces for display and every figure; Inter for interface text. Money is the
 * largest thing on the screen that earns it.
 */

import type { ReactNode } from "react";

export function PageTitle({
  children,
  lead,
  actions,
  id,
}: {
  children: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  id?: string;
}) {
  return (
    <header className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between md:gap-6">
      <div className="min-w-0">
        <h1 id={id} className="font-display text-[2.25rem] leading-[1.05] font-medium text-ink md:text-[3rem]">
          {children}
        </h1>
        {lead ? <p className="mt-2 max-w-[52ch] text-[0.9375rem] leading-relaxed text-ink-2">{lead}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function SectionHead({
  children,
  aside,
  id,
  className = "",
}: {
  children: ReactNode;
  aside?: ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${className}`}>
      <h2 id={id} className="eyebrow text-ink-3">
        {children}
      </h2>
      {aside ? <div className="shrink-0 text-[0.75rem] font-medium text-ink-3">{aside}</div> : null}
    </div>
  );
}

/** A label above a value. */
export function FieldLabel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`block text-[0.75rem] font-medium text-ink-3 ${className}`}>{children}</span>;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Figures
 * ──────────────────────────────────────────────────────────────────────────── */

export function Figure({
  children,
  size = "base",
  tone = "ink",
  className = "",
}: {
  children: ReactNode;
  size?: "sm" | "base" | "md" | "lg" | "xl";
  tone?: "ink" | "brand" | "muted" | "brick" | "onBrand";
  className?: string;
}) {
  const sizes = {
    sm: "text-[1rem]",
    base: "text-[1.25rem]",
    md: "text-[1.75rem]",
    lg: "text-[2.25rem]",
    xl: "text-[3rem] md:text-[3.75rem]",
  } as const;
  const tones = {
    ink: "text-ink",
    brand: "text-brand",
    muted: "text-ink-3",
    brick: "text-brick-ink",
    onBrand: "text-on-brand",
  } as const;
  return (
    <span className={`figure tabular leading-none ${sizes[size]} ${tones[tone]} ${className}`}>{children}</span>
  );
}

/** A small unit that follows a figure: "kg", "/kg", "RWF". */
export function Unit({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`font-sans text-[0.75rem] font-medium text-ink-3 ${className}`}>{children}</span>;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Surfaces
 * ──────────────────────────────────────────────────────────────────────────── */

export function Panel({
  children,
  className = "",
  tone = "surface",
  as: Tag = "div",
}: {
  children: ReactNode;
  className?: string;
  tone?: "surface" | "sunken" | "brand" | "plain";
  as?: "div" | "section" | "aside" | "article";
}) {
  const tones = {
    surface: "border-white/10 bg-white/[0.045]",
    sunken: "border-transparent bg-white/[0.035]",
    brand: "border-brand/20 bg-brand/10 text-ink",
    plain: "border-transparent bg-transparent",
  } as const;
  return <Tag className={`rounded-[22px] border backdrop-blur-md ${tones[tone]} ${className}`}>{children}</Tag>;
}

/** A calm inline note. */
export function Note({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: "neutral" | "caution" | "serious" | "brand";
  className?: string;
}) {
  const tones = {
    neutral: "bg-white/[0.04] text-ink-2",
    caution: "bg-amber/10 text-ink-2",
    serious: "bg-brick/10 text-ink-2",
    brand: "bg-brand/10 text-ink-2",
  } as const;
  return (
    <div className={`rounded-[16px] px-4 py-3 text-[0.8125rem] leading-relaxed ${tones[tone]} ${className}`}>
      {children}
    </div>
  );
}

export function DefinitionList({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <dl className={`flex flex-col gap-1 ${className}`}>{children}</dl>;
}

export function Definition({
  term,
  children,
  tone = "neutral",
}: {
  term: ReactNode;
  children: ReactNode;
  tone?: "neutral" | "caution" | "serious";
}) {
  const marks = {
    neutral: "text-ink",
    caution: "text-amber-ink",
    serious: "text-brick-ink",
  } as const;
  return (
    <div className="grid gap-x-4 gap-y-1 border-t border-white/[0.06] py-2.5 first:border-t-0 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
      <dt className={`text-[0.8125rem] leading-snug font-semibold ${marks[tone]}`}>{term}</dt>
      <dd className="text-[0.8125rem] leading-relaxed text-ink-2">{children}</dd>
    </div>
  );
}
