/**
 * Typography and surface primitives.
 *
 * One type scale for the whole product: the platform's own sans, tight headings,
 * tabular figures. A page title is 28–34px, a section label is 11px uppercase, and
 * money is the largest thing on the screen that earns it.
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
        <h1 id={id} className="font-display text-[1.75rem] leading-[1.08] font-semibold text-ink md:text-[2.125rem]">
          {children}
        </h1>
        {lead ? <p className="mt-1.5 max-w-[48ch] text-[0.9375rem] leading-relaxed text-ink-2">{lead}</p> : null}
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
    <div className={`flex items-baseline justify-between gap-4 pb-1 ${className}`}>
      <h2 id={id} className="eyebrow text-ink-3">
        {children}
      </h2>
      {aside ? <div className="shrink-0 text-[0.75rem] font-medium text-ink-3">{aside}</div> : null}
    </div>
  );
}

/** A label above a value. */
export function FieldLabel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`eyebrow block text-ink-3 ${className}`}>{children}</span>;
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
    sm: "text-[0.9375rem]",
    base: "text-[1.0625rem]",
    md: "text-[1.5rem]",
    lg: "text-[2rem]",
    xl: "text-[2.625rem] md:text-[3rem]",
  } as const;
  const tones = {
    ink: "text-ink",
    brand: "text-brand",
    muted: "text-ink-3",
    brick: "text-brick-ink",
    onBrand: "text-on-brand",
  } as const;
  return (
    <span className={`figure tabular leading-none ${sizes[size]} ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

/** A small unit that follows a figure: "kg", "/kg", "RWF". */
export function Unit({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span className={`font-sans text-[0.75rem] font-medium tracking-[0.01em] text-ink-3 ${className}`}>
      {children}
    </span>
  );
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
    surface: "bg-surface border-rule",
    sunken: "bg-sunk border-transparent",
    brand: "bg-brand border-brand text-on-brand",
    plain: "bg-transparent border-transparent",
  } as const;
  return <Tag className={`rounded-[20px] border ${tones[tone]} ${className}`}>{children}</Tag>;
}

/** A calm inline note. The tone changes the surface, never the body colour. */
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
    neutral: "bg-sunk text-ink-2",
    caution: "bg-amber-tint/70 text-ink-2",
    serious: "bg-brick-tint/60 text-ink-2",
    brand: "bg-brand-tint/70 text-ink-2",
  } as const;
  return (
    <div className={`rounded-[12px] px-3.5 py-3 text-[0.8125rem] leading-relaxed ${tones[tone]} ${className}`}>
      {children}
    </div>
  );
}

export function DefinitionList({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <dl className={`flex flex-col gap-3 ${className}`}>{children}</dl>;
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
    <div className="grid gap-x-4 gap-y-1 border-t border-rule pt-2.5 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
      <dt className={`text-[0.8125rem] leading-snug font-semibold ${marks[tone]}`}>{term}</dt>
      <dd className="text-[0.8125rem] leading-relaxed text-ink-2">{children}</dd>
    </div>
  );
}
