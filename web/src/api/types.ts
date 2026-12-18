/**
 * API types. Generated from api/openapi.json from Dec 10 onward; hand-written
 * copies must match that file. Keep in sync via api/openapi.json.
 */

export type Stage = "fresh" | "deteriorating" | "severe";

/** The produce types the photo check can recognise. */
export type Produce = "tomato" | "apple" | "banana" | "strawberry" | "avocado";

export type Strategy =
  | "full_price"
  | "discount_10"
  | "discount_20"
  | "discount_30"
  | "processor"
  | "feed"
  | "compost";

export interface StageProbs {
  fresh: number;
  deteriorating: number;
  severe: number;
}

export interface Health {
  status: "ok";
  version: string;
  model_loaded: boolean;
}

export interface Option {
  strategy: Strategy;
  label: string;
  net_value: number;
  allowed: boolean;
  reason: string | null;
  /** For retail options: the per-kg price after the discount, from the vendor's price. */
  unit_price_rwf_per_kg?: number | null;
  buyer_id: string | null;
}

/** Where a batch's condition came from. */
export type BatchSource = "ai_scan" | "manual";

export interface Batch {
  batch_id: string;
  qty_kg: number;
  /** The vendor's selling price per kilogram for this batch. Null when they named none. */
  sale_price_rwf_per_kg?: number | null;
  /** The price the engine actually used, after any fallback. */
  effective_sale_price_rwf_per_kg?: number;
  /** Whose price that was: the batch's, the vendor's saved default, or the example. */
  sale_price_source?: "vendor" | "vendor_default" | "example";
  /** The produce type the photo check recognised, when one was recorded. */
  produce?: Produce | null;
  /** "ai_scan": a photo check, then the vendor confirmed a condition. "manual": the vendor's own entry. */
  source: BatchSource;
  /** The condition the vendor confirmed. Every recommendation uses this one. Null when it was never confirmed. */
  confirmed_stage: Stage | null;
  confirmed_at: string | null;
  /** The photo check's probabilities, as it gave them. Null for a manual entry: nothing was estimated. */
  stage_probs: StageProbs | null;
  ai_stage: Stage | null;
  ai_confidence: number | null;
  /** True when the photo check's confidence was under the configured threshold. Null for a manual entry. */
  needs_human_check: boolean | null;
  mold_flag: boolean;
  days_since_scan: number;
  handled: boolean;
  handled_strategy: Strategy | null;
  /**
   * Seeded sample inventory, not the vendor's own produce. Optional because older
   * fixtures and cached responses predate it; the API always sends it.
   */
  is_demo?: boolean;
  /**
   * True when a thumbnail is stored. The bytes come from `GET /batches/{id}/photo`,
   * which needs the vendor's token: render them with `BatchPhoto`, not an `<img src>`.
   * Optional because fixtures may predate it; the API always sends it.
   */
  has_photo?: boolean;
  best_move: Option | null;
  loss_if_wait_1d_rwf: number | null;
}

/** A batch whose condition the vendor confirmed: the only kind that is recommended or valued. */
export type ConfirmedBatch = Batch & { confirmed_stage: Stage };

export interface BatchList {
  /** Every batch with a vendor-confirmed condition. */
  batches: ConfirmedBatch[];
  /** Scanned batches nobody confirmed: no recommendation, no value, in no total. */
  unconfirmed: Batch[];
  money_at_risk_tomorrow_rwf: number | null;
  sort: string;
  urgent_count: number;
  urgent_value_rwf: number;
}

export interface CostOfWaiting {
  today: number;
  wait_1d: number;
  wait_2d: number;
  best_strategy: { today: Strategy; wait_1d: Strategy; wait_2d: Strategy } | null;
}

export interface Breakeven {
  parameter: string;
  current: number;
  flip_at: number;
  sentence: string;
}

export interface Recommendation {
  batch_id: string;
  /** The per-kilogram price behind every figure, and whose price it is. */
  sale_price?: { per_kg: number; source: "vendor" | "vendor_default" | "example" } | null;
  top: Option;
  explanation: string;
  options: Option[];
  cost_of_waiting: CostOfWaiting;
  breakeven: Breakeven | null;
  assumptions_used: Record<string, number | string | null>;
  tags: string[];
}

export interface Act {
  batch_id: string;
  /** The price this action was valued at, frozen when it was recorded. */
  sale_price_rwf_per_kg?: number | null;
  /**
   * The exchange rate in force when this action was recorded. A USD figure for an
   * old action converts at this rate, not today's, so history never moves.
   */
  exchange_rate?: number | null;
  strategy: Strategy;
  label: string | null;
  net_value: number | null;
  /**
   * The batch's weight when the action was recorded. Frozen with the action, so a
   * later correction to the batch cannot restate what this figure was computed for.
   * Null only for actions recorded before schema v3.
   */
  qty_kg?: number | null;
  /**
   * What waiting one more day was expected to cost on this batch when the action
   * was recorded. Frozen with the action like the weight and the price, so Impact
   * reports what the vendor was shown rather than today's recomputation.
   * Null only for actions recorded before schema v7.
   */
  loss_if_wait_1d_rwf?: number | null;
  handled_at: string;
  /**
   * The economic parameters this action was valued at, including the what-if
   * overrides the screen was showing. `what_if` is true when they differ from the
   * configured nominal values, so the ledger never hides a hypothetical price.
   */
  assumptions_used: Record<string, number | string | null>;
  what_if: boolean;
}

export interface Impact {
  simulated: true;
  headline: SimHeadline | null;
  totals: {
    batches_handled: number;
    /**
     * Kilograms covered by the recorded actions, at the quantity each was recorded
     * at. Not today's batch weights: a correction changes the batch, not history.
     */
    kg_handled: number;
    expected_recovered_rwf: number | null;
    /**
     * Actions recorded before their quantity was stored. Counted separately rather
     * than added to `kg_handled` from today's weight, which is not what they were
     * valued at.
     */
    actions_without_recorded_quantity?: number;
    /**
     * What one more day of waiting was expected to cost on each handled batch, at
     * the moment the vendor acted. Summed from the stored actions, never recomputed:
     * the batches are handled now and may have been corrected since. Null when no
     * action carries the figure.
     */
    estimated_value_lost_waiting_rwf?: number | null;
    /** Actions recorded before that figure was stored. Counted, never estimated. */
    actions_without_recorded_waiting_loss?: number;
  };
  session_ledger: Act[];
}

/**
 * What the photo check saw.
 *
 * `reading: "inconclusive"` means no stage is named (`top_stage` is null) and the
 * vendor must decide from looking at the produce. The screen must not answer that
 * with a stamp, a suggested condition, or a confidence printed as if it were the
 * certainty of a label.
 */
export interface ScanResult {
  stage_probs: StageProbs;
  top_stage: Stage | null;
  reading: "reading" | "inconclusive";
  confidence: number;
  needs_human_check: boolean;
  note: string;
  /** The produce the recogniser saw, or null when it was not available. */
  produce?: Produce | null;
  produce_confidence?: number | null;
  model_version: string | null;
}

/** The photo check's measured performance, from `GET /scan/model`. */
export interface ModelCard {
  model_version: string;
  test_images: number;
  accuracy: number;
  per_class: Record<Stage, { support: number; precision: number; recall: number }>;
  confidence_test: { threshold: number; coverage: number; accuracy_on_covered: number | null };
  thresholds: { human_check_below_confidence: number; min_margin: number };
  statement: string;
  split: string;
  note: string;
}

export type Currency = "RWF" | "USD";

/** The vendor's own account: name, saved price and display currency. */
export interface VendorProfile {
  vendor_id: string;
  name: string;
  currency: Currency;
  default_sale_price_rwf_per_kg: number | null;
  example_sale_price_rwf_per_kg: number;
  created_at: string;
}

/**
 * The currency settings in force, from `GET /currency`.
 *
 * `rate` is a dated, published figure. `unit_of_record` is always RWF: every stored
 * amount is in francs, and USD figures are derived from them for display.
 */
export interface CurrencySettings {
  currency: Currency;
  unit_of_record: "RWF";
  supported: Currency[];
  rate: { rwf_per_usd: number; retrieved_at: string; provider: string; source?: string };
  policy: string;
}

export interface Config {
  assumptions: Record<string, unknown>;
  buyers: Record<string, unknown>;
  prices: Record<string, unknown>;
}

export interface Stat {
  mean: number;
  p05: number;
  p95: number;
}

/**
 * Which workflow a simulation result describes. Every result file says so, and the
 * Impact screen reads it from the file instead of assuming it.
 */
export interface SimDesign {
  /** The earlier design: the engine used the photo check's probabilities directly, with no vendor. */
  id: "engine_on_photo_check_probabilities";
  label: string;
  description: string;
}

export interface SimHeadline {
  simulated: boolean;
  design: SimDesign;
  n_runs: number;
  notes: string;
  summary: {
    runs: number;
    revenue_rwf: Record<string, Stat>;
    binned_kg: Record<string, Stat>;
    gain_vs_baseline: {
      revenue_pct: Stat;
      binned_reduction_pct: Stat;
    };
    // `at_risk_recovered_pct` was here and is gone on purpose: it was the same
    // arithmetic as `binned_reduction_pct` under a name that sounded like a second
    // result. See sim/sim/scenarios.py.
    share_sold_at_discount_pct: Stat;
    gain_vs_rule_of_thumb?: {
      revenue_pct: Stat;
      binned_reduction_pct: Stat;
    };
  };
  timeline: {
    run: number;
    days: { day: number; baseline_revenue_rwf: number; salvage_revenue_rwf: number }[];
  };
}

export interface SensitivityRow {
  parameter: "shelf_life_speed" | "discount_boost" | "processor_price";
  value: number;
  gain_pct: number;
}

export interface Sensitivity {
  simulated: boolean;
  design: SimDesign;
  n_runs: number;
  rows: SensitivityRow[];
}

export interface Misspecification {
  simulated: boolean;
  design: SimDesign;
  n_runs: number;
  cases: Record<string, number>;
  worst_case_gain_pct: number;
  headline: string;
}

export interface ValueOfModel {
  simulated: boolean;
  design: SimDesign;
  n_runs: number;
  no_model: { revenue_mean: number; binned_mean: number; gain_vs_baseline_pct: number };
  real_model: { revenue_mean: number; binned_mean: number; gain_vs_baseline_pct: number };
  oracle: { revenue_mean: number; binned_mean: number; gain_vs_baseline_pct: number };
  model_worth_rwf_vs_no_model: number;
  headline: string;
}

/** One recorded event for a batch, oldest first. */
export interface BatchEvent {
  at: string;
  kind: "created" | "confirmed" | "corrected" | "removed" | "action_recorded" | "action_reversed";
  detail: Record<string, unknown>;
}

export interface BatchHistory {
  batch_id: string;
  events: BatchEvent[];
}
