/**
 * API types. Generated from api/openapi.json from Dec 10 onward; hand-written
 * copies must match that file. Keep in sync via api/openapi.json.
 */

export type Stage = "fresh" | "deteriorating" | "severe";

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
  buyer_id: string | null;
}

export interface Batch {
  batch_id: string;
  qty_kg: number;
  stage_probs: StageProbs;
  top_stage: Stage;
  mold_flag: boolean;
  days_since_scan: number;
  handled: boolean;
  handled_strategy: Strategy | null;
  photo_thumb: string | null;
  best_move: Option | null;
  loss_if_wait_1d_rwf: number | null;
}

export interface BatchList {
  batches: Batch[];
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
  strategy: Strategy;
  label: string | null;
  net_value: number | null;
  handled_at: string;
}

export interface Impact {
  simulated: true;
  headline: SimHeadline | null;
  totals: {
    batches_handled: number;
    kg_handled: number;
    expected_recovered_rwf: number | null;
  };
  session_ledger: Act[];
}

export interface ScanResult {
  stage_probs: StageProbs;
  top_stage: Stage;
  confidence: number;
  needs_human_check: boolean;
  note: string;
  model_version: string | null;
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

export interface SimHeadline {
  simulated: boolean;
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
    at_risk_recovered_pct: Stat;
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
  n_runs: number;
  rows: SensitivityRow[];
}

export interface Misspecification {
  simulated: boolean;
  n_runs: number;
  cases: Record<string, number>;
  worst_case_gain_pct: number;
  headline: string;
}

export interface ValueOfModel {
  simulated: boolean;
  n_runs: number;
  no_model: { revenue_mean: number; binned_mean: number; gain_vs_baseline_pct: number };
  real_model: { revenue_mean: number; binned_mean: number; gain_vs_baseline_pct: number };
  oracle: { revenue_mean: number; binned_mean: number; gain_vs_baseline_pct: number };
  model_worth_rwf_vs_no_model: number;
  headline: string;
}
