import type { Batch } from "../api/types";
import { STAGE_LABEL, percent } from "../lib/format";
import { bestStage } from "../lib/stage";

type Condition = Pick<
  Batch,
  "source" | "stage_probs" | "ai_stage" | "ai_confidence" | "confirmed_stage" | "needs_human_check"
>;

/**
 * Where a batch's condition came from, in plain words. The photo check names a
 * condition when it is confident; when it abstains, its closest match is the
 * best guess the app uses. A manual entry is the only path with no photo check.
 */
export function conditionNote(batch: Condition): { note: string; unsure: boolean } {
  const unsure = batch.needs_human_check === true;
  if (batch.source === "manual") {
    return { note: "Condition entered by hand. No photo check was used.", unsure: false };
  }
  // No confidence is reported when none was recorded; nothing is filled in.
  // `percent` takes a share out of 100; the confidence is stored as a share of 1.
  const howSure = typeof batch.ai_confidence === "number" ? ` (${percent(batch.ai_confidence * 100)} sure)` : "";

  if (!batch.ai_stage) {
    if (!batch.stage_probs) {
      return { note: "No photo-check reading was recorded for this batch.", unsure };
    }
    const guess = bestStage(batch.stage_probs);
    const said = `The photo check's best guess was ${STAGE_LABEL[guess]}${howSure}.`;
    if (batch.confirmed_stage === null || batch.confirmed_stage === undefined) {
      return { note: `${said} The condition was never confirmed, so this batch gets no recommendation.`, unsure };
    }
    if (batch.confirmed_stage === guess) {
      return { note: `${said} That is the condition used.`, unsure };
    }
    return { note: `${said} ${STAGE_LABEL[batch.confirmed_stage]} is used instead.`, unsure };
  }

  const said = `The photo check said ${STAGE_LABEL[batch.ai_stage]}${howSure}.`;
  if (batch.confirmed_stage === null || batch.confirmed_stage === undefined) {
    return { note: `${said} The condition was never confirmed, so this batch gets no recommendation.`, unsure };
  }
  if (batch.confirmed_stage === batch.ai_stage) {
    return { note: `${said} That is the condition used.`, unsure };
  }
  return {
    note: `${said} ${STAGE_LABEL[batch.confirmed_stage]} is used instead.`,
    unsure,
  };
}

/** One line for Stock and Recommendation: where the condition came from. */
export function ConditionNote({ batch }: { batch: Condition }) {
  const { note } = conditionNote(batch);
  return <p className="text-[0.75rem] leading-relaxed text-ink-3">{note}</p>;
}
