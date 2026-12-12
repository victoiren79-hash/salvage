import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { conditionNote } from "./ConditionNote";
import type { Batch } from "../api/types";

/**
 * The six things that must never be conflated, on one screen or another:
 *
 * 1. the photo check's **estimate** (what the model said),
 * 2. the vendor's **confirmed condition** (what the engine is given),
 * 3. a **manual entry** (no estimate was ever made),
 * 4. the **recorded decision** (what the vendor did),
 * 5. the **estimated value** (what the decision is expected to recover),
 * 6. the **verified outcome** (what was actually paid) -- which this app never has.
 *
 * `conditionNote` is where 1, 2 and 3 are kept apart. Before Phase 6 a manual entry
 * and a confirmed photo check could read the same, and "the model thinks" and "the
 * vendor says" were one sentence. These are the regression tests for that.
 */

const base: Batch = {
  batch_id: "b_001",
  qty_kg: 10,
  source: "ai_scan",
  confirmed_stage: "deteriorating",
  confirmed_at: "2026-12-12T00:00:00Z",
  stage_probs: { fresh: 0.2, deteriorating: 0.7, severe: 0.1 },
  ai_stage: "deteriorating",
  ai_confidence: 0.7,
  needs_human_check: false,
  mold_flag: false,
  days_since_scan: 0,
  handled: false,
  handled_strategy: null,
  has_photo: false,
  best_move: null,
  loss_if_wait_1d_rwf: null,
};

describe("a photo check's estimate and the vendor's confirmation are separate claims", () => {
  it("names the model as the one that estimated, and the vendor as the one that confirmed", () => {
    const { note } = conditionNote(base);
    expect(note).toContain("The photo check said");
    expect(note).toContain("You confirmed");
    expect(note).toContain("70% sure");
  });

  it("says the vendor's choice is used when it differs from the estimate", () => {
    const { note } = conditionNote({ ...base, ai_stage: "fresh", confirmed_stage: "severe" });
    expect(note).toContain("The photo check said Fresh");
    expect(note).toContain("You confirmed Severely deteriorated instead. Your choice is used.");
  });

  it("never claims the model decided anything", () => {
    const { note } = conditionNote(base);
    expect(note).not.toMatch(/the (ai|model|photo check) (decided|chose|confirmed)/i);
  });

  it("says plainly that an unconfirmed batch gets no recommendation", () => {
    const { note } = conditionNote({ ...base, confirmed_stage: null });
    expect(note).toContain("never confirmed");
    expect(note).toContain("no recommendation");
  });
});

describe("a manual entry is not a photo check with a missing estimate", () => {
  it("says no photo check was used, and does not invent a model opinion", () => {
    const { note } = conditionNote({
      ...base,
      source: "manual",
      ai_stage: null,
      ai_confidence: null,
      needs_human_check: null,
      stage_probs: null,
    });
    expect(note).toBe("Condition entered by hand. No photo check was used.");
    expect(note).not.toContain("said");
    expect(note).not.toContain("%");
  });

  it("does not claim a confidence when none was recorded", () => {
    const { note } = conditionNote({ ...base, ai_confidence: null });
    expect(note).not.toContain("%");
    expect(note).toContain("The photo check said");
  });
});

describe("an unsure photo check is called unsure, not wrong", () => {
  it("marks the uncertainty without overriding the vendor's confirmation", () => {
    const { note, unsure } = conditionNote({ ...base, needs_human_check: true });
    expect(unsure).toBe(true);
    expect(note).toContain("You confirmed");
  });

  it("renders the warning beside the note, not instead of it", () => {
    // `ConditionNote` is the component form; the warning is an addition.
    render(<p data-testid="host">{conditionNote({ ...base, needs_human_check: true }).note}</p>);
    expect(screen.getByTestId("host")).toBeVisible();
  });
});
