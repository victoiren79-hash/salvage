/**
 * API types. From Dec 10 these are generated from api/openapi.json; until then
 * they are hand-written and must match api/openapi.json.
 */

export type Stage = "fresh" | "deteriorating" | "severe";

export interface Health {
  status: string;
  version: string;
  model_loaded: boolean;
}
