import type { Batch } from "../api/types";
import { STAGE_LABEL, percent } from "../lib/format";

type Condition = Pick<
  Batch,
  "source" | "ai_stage" | "ai_confidence" | "confirmed_stage" | "needs_human_check"
>;

/**
 * Where a batch's condition came from, in plain words: what the photo check
 * estimated, and what the vendor confirmed. The two are said separately, and
 * neither stands in for the other.
 */
export function conditionNote(batch: Condition): { note: string; unsure: boolean } {
  const unsure = batch.needs_human_check === true;
  if (batch.source === "manual" || !batch.ai_stage) {
    return { note: "Condition entered by hand. No photo check was used.", unsure: false };
  }
  // No confidence is reported when none was recorded; nothing is filled in.
  // `percent` takes a share out of 100; the confidence is stored as a share of 1.
  const howSure = typeof batch.ai_confidence === "number" ? ` (${percent(batch.ai_confidence * 100)} sure)` : "";
  const said = `The photo check said ${STAGE_LABEL[batch.ai_stage]}${howSure}.`;
  if (batch.confirmed_stage === null || batch.confirmed_stage === undefined) {
    return { note: `${said} The condition was never confirmed, so this batch gets no recommendation.`, unsure };
  }
  if (batch.confirmed_stage === batch.ai_stage) {
    return { note: `${said} You confirmed it.`, unsure };
  }
  return {
    note: `${said} You confirmed ${STAGE_LABEL[batch.confirmed_stage]} instead. Your choice is used.`,
    unsure,
  };
}

/** One line for Stock and Recommendation: the condition's provenance, and whether the photo check was unsure. */
export function ConditionNote({ batch }: { batch: Condition }) {
  const { note, unsure } = conditionNote(batch);
  return (
    <p className="text-[0.75rem] leading-relaxed text-ink-3">
      {note}
      {unsure ? <span className="font-semibold text-amber-ink"> The photo check was unsure.</span> : null}
    </p>
  );
}
