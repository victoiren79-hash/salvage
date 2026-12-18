import type { Stage, StageProbs } from "../api/types";

/** Best to worst; the order is also the tie-break when two probabilities match. */
export const STAGES: Stage[] = ["fresh", "deteriorating", "severe"];

/**
 * The model's closest match. When the photo check abstains, `top_stage` is
 * null but the probabilities still carry a best guess; the app uses it so the
 * vendor is never asked to do the classification by hand.
 */
export function bestStage(probs: StageProbs): Stage {
  return STAGES.reduce((best, stage) => (probs[stage] > probs[best] ? stage : best), STAGES[0]);
}
