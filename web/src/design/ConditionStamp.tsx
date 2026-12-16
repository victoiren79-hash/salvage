/**
 * Condition, drawn as a stamp rather than a pill.
 *
 * The condition is the field the engine is given, so it is the field a vendor
 * re-reads most. A pastel capsule reads as a notification badge; a squared,
 * ruled label with a glyph and the word reads as a state someone asserted.
 *
 * Never colour alone: every stamp carries a glyph and its own word, and the
 * three differ in shape as well as hue — leaf, triangle, circle. The word is the
 * primary signal and survives greyscale, high contrast and every form of colour
 * blindness. The `label` override exists for a longer phrase where the stamp
 * sits in running text (e.g. inside a confirmation sentence).
 */

import type { Stage } from "../api/types";
import { Icon, type IconName } from "./Icon";

export const STAGE_TEXT: Record<Stage, string> = {
  fresh: "Fresh",
  deteriorating: "Deteriorating",
  severe: "Severely deteriorated",
};

/** A short form for table cells and dense rows. */
export const STAGE_SHORT: Record<Stage, string> = {
  fresh: "Fresh",
  deteriorating: "Deteriorating",
  severe: "Severe",
};

const STYLES: Record<Stage, { icon: IconName; text: string; surface: string; edge: string }> = {
  fresh: {
    icon: "leaf",
    text: "text-brand",
    surface: "bg-brand-tint",
    edge: "border-brand/25",
  },
  deteriorating: {
    icon: "warning",
    text: "text-amber-ink",
    surface: "bg-amber-tint",
    edge: "border-amber/45",
  },
  severe: {
    icon: "alert",
    text: "text-brick-ink",
    surface: "bg-brick-tint",
    edge: "border-brick/35",
  },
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
  const style = STYLES[stage];
  const scale =
    size === "sm"
      ? "gap-1 px-2 py-0.5 text-[0.6875rem]"
      : "gap-1.5 px-2.5 py-1 text-[0.75rem]";
  return (
    <span
      className={`inline-flex items-center rounded-full border font-bold tracking-[0.01em] ${scale} ${style.surface} ${style.edge} ${style.text} ${className}`}
    >
      <Icon name={style.icon} size={size === "sm" ? 12 : 13} strokeWidth={2} />
      {short ? STAGE_SHORT[stage] : STAGE_TEXT[stage]}
    </span>
  );
}

/**
 * The neutral stamp: a batch whose condition nobody confirmed, or one already
 * handled. Dashed edge, because nothing was asserted about it.
 */
export function UnconfirmedStamp({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-dashed border-rule-strong bg-transparent px-2.5 py-1 text-[0.75rem] font-semibold text-ink-3 ${className}`}
    >
      <Icon name="info" size={13} strokeWidth={2} />
      Not confirmed
    </span>
  );
}

export function HandledStamp({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-rule bg-sunk px-2.5 py-1 text-[0.75rem] font-semibold text-ink-3 ${className}`}
    >
      <Icon name="check" size={13} strokeWidth={2} />
      Handled
    </span>
  );
}
