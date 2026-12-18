/**
 * Condition, as a soft pill.
 *
 * A translucent tint, a glyph, and the word. The word is the signal; colour and
 * glyph are second cues, never the only one.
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

const STYLE: Record<Stage, { surface: string; text: string; icon: IconName }> = {
  fresh: { surface: "bg-leaf/12", text: "text-leaf-ink", icon: "leaf" },
  deteriorating: { surface: "bg-amber/14", text: "text-amber-ink", icon: "warning" },
  severe: { surface: "bg-brick/14", text: "text-brick-ink", icon: "alert" },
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
  const scale = size === "sm" ? "gap-1.5 px-2.5 py-1 text-[0.75rem]" : "gap-1.5 px-3 py-1.5 text-[0.8125rem]";
  return (
    <span
      className={`inline-flex items-center rounded-full font-semibold ${style.surface} ${style.text} ${scale} ${className}`}
    >
      <Icon name={style.icon} size={size === "sm" ? 12 : 14} strokeWidth={2.2} className="shrink-0" />
      {short ? STAGE_SHORT[stage] : STAGE_TEXT[stage]}
    </span>
  );
}

export function UnconfirmedStamp({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-[0.75rem] font-semibold text-ink-3 ${className}`}
    >
      <Icon name="info" size={12} strokeWidth={2} />
      Not confirmed
    </span>
  );
}

export function HandledStamp({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full bg-leaf/12 px-3 py-1.5 text-[0.75rem] font-semibold text-leaf-ink ${className}`}
    >
      <Icon name="check" size={12} strokeWidth={2.4} />
      Handled
    </span>
  );
}
