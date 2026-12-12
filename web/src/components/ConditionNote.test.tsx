import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Batch } from "../api/types";
import { ConditionNote, conditionNote } from "./ConditionNote";

/**
 * The one line that Stock and Recommendation show under a batch's condition:
 * what the photo check estimated, and what the vendor confirmed, said separately.
 * The batches below are stand-ins with the API's shape, not vendor data.
 */

const record: Batch = {
  batch_id: "b_004",
  qty_kg: 20,
  source: "ai_scan",
  confirmed_stage: "fresh",
  confirmed_at: "2026-12-11T10:00:00Z",
  stage_probs: { fresh: 0.72, deteriorating: 0.21, severe: 0.07 },
  ai_stage: "fresh",
  ai_confidence: 0.72,
  needs_human_check: false,
  mold_flag: false,
  days_since_scan: 0,
  handled: false,
  handled_strategy: null,
  photo_thumb: null,
  best_move: null,
  loss_if_wait_1d_rwf: null,
};

describe("condition note", () => {
  it("says a condition was entered by hand, and claims no photo check", () => {
    const byHand: Batch = {
      ...record,
      source: "manual",
      stage_probs: null,
      ai_stage: null,
      ai_confidence: null,
      needs_human_check: null,
    };
    const { note, unsure } = conditionNote(byHand);
    expect(note).toBe("Condition entered by hand. No photo check was used.");
    expect(unsure).toBe(false);
  });

  it("says what the photo check estimated and that the vendor confirmed it", () => {
    const { note, unsure } = conditionNote(record);
    expect(note).toBe("The photo check said Fresh (72% sure). You confirmed it.");
    expect(unsure).toBe(false);
  });

  it("keeps the estimate and the confirmation apart when they differ", () => {
    const { note } = conditionNote({ ...record, confirmed_stage: "severe" });
    expect(note).toBe(
      "The photo check said Fresh (72% sure). You confirmed Severely deteriorated instead. Your choice is used.",
    );
  });

  it("reports no confidence when none was recorded", () => {
    const { note } = conditionNote({ ...record, ai_confidence: null });
    expect(note).toBe("The photo check said Fresh. You confirmed it.");
    expect(note).not.toContain("%");
  });

  it("marks a photo check that was unsure", () => {
    const { note, unsure } = conditionNote({
      ...record,
      ai_stage: "deteriorating",
      ai_confidence: 0.45,
      needs_human_check: true,
      confirmed_stage: "deteriorating",
    });
    expect(unsure).toBe(true);
    expect(note).toBe("The photo check said Deteriorating (45% sure). You confirmed it.");
  });

  it("says when a condition was never confirmed", () => {
    const { note } = conditionNote({ ...record, confirmed_stage: null });
    expect(note).toBe(
      "The photo check said Fresh (72% sure). The condition was never confirmed, so this batch gets no recommendation.",
    );
  });

  it("shows the unsure flag in words, not only as a number", () => {
    render(
      <ConditionNote
        batch={{ ...record, ai_confidence: 0.45, needs_human_check: true, confirmed_stage: "deteriorating" }}
      />,
    );
    expect(screen.getByText(/The photo check was unsure\./)).toBeVisible();
  });
});
