/**
 * Condition, as a quiet state label rather than a badge.
 *
 * A small coloured dot, the condition word, and a neutral surface. The word is the
 * signal; the dot is a second cue, never the only one. Three states differ by word
 * and dot, so the label survives greyscale and colour blindness.
 */

import type { Stage } from "../api/types";
import { Icon } from "./Icon";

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

const DOT: Record<Stage, string> = {
  fresh: "bg-brand",
  deteriorating: "bg-amber",
  severe: "bg-brick",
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
  const scale = size === "sm" ? "gap-1.5 px-2 py-0.5 text-[0.75rem]" : "gap-2 px-2.5 py-1 text-[0.8125rem]";
  return (
    <span
      className={`inline-flex items-center rounded-full bg-sunk font-semibold text-ink-2 ${scale} ${className}`}
    >
      <span aria-hidden="true" className={`h-[0.4375rem] w-[0.4375rem] shrink-0 rounded-full ${DOT[stage]}`} />
      {short ? STAGE_SHORT[stage] : STAGE_TEXT[stage]}
    </span>
  );
}

export function UnconfirmedStamp({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full bg-sunk px-2.5 py-1 text-[0.8125rem] font-semibold text-ink-2 ${className}`}
    >
      <Icon name="info" size={13} strokeWidth={2} />
      Not confirmed
    </span>
  );
}

export function HandledStamp({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full bg-sunk px-2.5 py-1 text-[0.8125rem] font-semibold text-ink-2 ${className}`}
    >
      <Icon name="check" size={13} strokeWidth={2.2} className="text-brand" />
      Handled
    </span>
  );
}
