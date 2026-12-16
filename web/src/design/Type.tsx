/**
 * Typography and surface primitives.
 *
 * Two voices: Newsreader for display and every figure, Archivo for interface
 * text. A page title is 36–56px, a section label is 10px uppercase, and money
 * is the largest thing on the screen that earns it.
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
        <h1 id={id} className="font-display text-[2.25rem] leading-[0.98] font-medium text-ink md:text-[3rem]">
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
    <div className={`flex items-baseline justify-between gap-4 border-b border-ink pb-1.5 ${className}`}>
      <h2 id={id} className="eyebrow text-ink">
        {children}
      </h2>
      {aside ? <div className="shrink-0 text-[0.6875rem] font-medium text-ink-3">{aside}</div> : null}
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
    <span className={`figure tabular leading-none ${sizes[size]} ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

/** A small unit that follows a figure: "kg", "/kg", "RWF". */
export function Unit({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span className={`font-sans text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-ink-3 ${className}`}>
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
  return <Tag className={`rounded-[4px] border ${tones[tone]} ${className}`}>{children}</Tag>;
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
    caution: "bg-amber-tint/80 text-ink-2",
    serious: "bg-brick-tint/70 text-ink-2",
    brand: "bg-brand-tint/80 text-ink-2",
  } as const;
  return (
    <div className={`border-l-2 px-3.5 py-3 text-[0.8125rem] leading-relaxed ${
      tone === "neutral" ? "border-rule-strong" : tone === "caution" ? "border-amber" : tone === "serious" ? "border-brick" : "border-brand"
    } ${tones[tone]} ${className}`}>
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
