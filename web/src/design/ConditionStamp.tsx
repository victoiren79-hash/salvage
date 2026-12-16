/**
 * Condition, as a stamp rather than a badge.
 *
 * A ruled box, a glyph, and the word. The word is the signal; colour and glyph
 * are second cues, never the only one, so the stamp survives greyscale and
 * colour blindness. Three states differ by word and glyph.
 */

import type { Stage } from "../api/types";
import { Icon, type IconName } from "./Icon";

export const STAGE_TEXT: Record<Stage, string> = {
  fresh: "Fresh",
  deteriorating: "Deteriorating",
  severe: "Severely deteriorated",
};

/** A short form for dense rows. */
export const STAGE_SHORT: Record<Stage, string> = {
  fresh: "Fresh",
  deteriorating: "Deteriorating",
  severe: "Severe",
};

const STYLE: Record<Stage, { border: string; surface: string; text: string; icon: IconName }> = {
  fresh: { border: "border-brand/40", surface: "bg-brand-tint", text: "text-brand", icon: "leaf" },
  deteriorating: { border: "border-amber/50", surface: "bg-amber-tint", text: "text-amber-ink", icon: "warning" },
  severe: { border: "border-brick/40", surface: "bg-brick-tint", text: "text-brick-ink", icon: "alert" },
};

export type StampSize = "sm" | "md";

export function ConditionStamp({
  stage,
  size = "md",
  short = false,
  className = "",
}: {
  stage: Stage;
  size?: StampSize;
  short?: boolean;
  className?: string;
}) {
  const style = STYLE[stage];
  const scale =
    size === "sm"
      ? "gap-1 px-1.5 py-[3px] text-[0.6875rem] tracking-[0.1em]"
      : "gap-1.5 px-2 py-1 text-[0.6875rem] tracking-[0.1em]";
  return (
    <span
      className={`inline-flex items-center border font-semibold uppercase ${style.border} ${style.surface} ${style.text} ${scale} ${className}`}
    >
      <Icon name={style.icon} size={size === "sm" ? 10 : 12} strokeWidth={2.4} className="shrink-0" />
      {short ? STAGE_SHORT[stage] : STAGE_TEXT[stage]}
    </span>
  );
}

export function UnconfirmedStamp({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 border border-rule-strong bg-transparent px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-[0.1em] text-ink-3 ${className}`}
    >
      <Icon name="info" size={12} strokeWidth={2} />
      Not confirmed
    </span>
  );
}

export function HandledStamp({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 border border-brand/30 bg-brand-tint px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-[0.1em] text-brand ${className}`}
    >
      <Icon name="check" size={12} strokeWidth={2.4} />
      Handled
    </span>
  );
}
