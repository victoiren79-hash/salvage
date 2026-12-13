/**
 * Typography and surface primitives.
 *
 * One place that decides what a page title, a section head, a figure and a label
 * look like, so eight screens cannot drift into eight type scales.
 *
 * The scale is a fifth apart where it matters (13 / 15 / 17 / 21 / 28 / 40) and
 * the two voices are strictly separated: display and money in the serif, every
 * piece of interface text in the grotesque.
 */

import type { ReactNode } from "react";

/* ────────────────────────────────────────────────────────────────────────────
 * Page and section headings
 * ──────────────────────────────────────────────────────────────────────────── */

export function PageTitle({
  children,
  lead,
  actions,
  id,
}: {
  children: ReactNode;
  /** One sentence under the title, set in the serif italic as a standfirst. */
  lead?: ReactNode;
  /** Right-aligned on desktop, below the title on mobile. */
  actions?: ReactNode;
  id?: string;
}) {
  return (
    <header className="flex flex-col gap-1.5 border-b border-rule pb-4 md:flex-row md:items-end md:justify-between md:gap-6">
      <div className="min-w-0">
        <h1
          id={id}
          className="font-display text-[1.75rem] leading-[1.1] font-semibold tracking-[-0.018em] text-ink md:text-[2.125rem]"
        >
          {children}
        </h1>
        {lead ? (
          <p className="mt-1 max-w-[46ch] font-display text-[0.9375rem] leading-snug text-ink-3 italic">
            {lead}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/**
 * A section head with a rule that runs to the edge of its column. The rule is the
 * section boundary — it replaces a card border and lets the content sit on paper.
 */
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
    <div className={`flex items-baseline justify-between gap-4 border-b border-rule pb-2 ${className}`}>
      <h2 id={id} className="eyebrow text-ink-2">
        {children}
      </h2>
      {aside ? <div className="shrink-0 text-[0.75rem] text-ink-3">{aside}</div> : null}
    </div>
  );
}

/** A label above a value. The unit of every summary block in the product. */
export function FieldLabel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`eyebrow block text-ink-3 ${className}`}>{children}</span>;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Figures
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * A money figure. The serif is what makes it read as an amount rather than as a
 * word, and `tabular` keeps a column of them aligned.
 *
 * `size` is the type size, not a semantic level: a figure is never a heading, so
 * it carries no heading role.
 */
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
    md: "text-[1.3125rem]",
    lg: "text-[1.75rem]",
    xl: "text-[2.5rem] md:text-[3rem]",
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
    <span className={`font-sans text-[0.75rem] font-medium tracking-[0.02em] text-ink-3 ${className}`}>
      {children}
    </span>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Surfaces
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * A ruled panel. Structure without elevation: a hairline border and a paper
 * surface, no shadow. This is the workhorse container and the replacement for
 * the old rounded `bg-card` card.
 */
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
    sunken: "bg-sunk border-rule",
    brand: "bg-brand border-brand text-on-brand",
    plain: "bg-transparent border-rule",
  } as const;
  return (
    <Tag className={`rounded-sm border ${tones[tone]} ${className}`}>{children}</Tag>
  );
}

/**
 * A quoted statement — the honesty notes, the engine's explanation. The left rule
 * is the quotation mark; the serif italic is the voice.
 */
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
    neutral: "border-rule-strong text-ink-2",
    caution: "border-amber text-ink",
    serious: "border-brick text-ink",
    brand: "border-brand text-ink-2",
  } as const;
  return (
    <div className={`border-l-2 pl-3 font-display text-[0.875rem] leading-relaxed ${tones[tone]} ${className}`}>
      {children}
    </div>
  );
}

/**
 * A numbered or glyph-led list row used by the "what these numbers are" keys.
 * Definition pairs, so the term and its explanation stay associated for a screen
 * reader instead of being two loose paragraphs.
 */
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
    neutral: "text-brand",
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
