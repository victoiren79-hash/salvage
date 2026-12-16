/**
 * Scan: photo -> estimate -> the vendor's confirmation -> the move.
 *
 * The condition is the vendor's decision, never the model's. Nothing enters the
 * stall until they choose it. Weight and price are part of the crate, so they are
 * written inline on this screen — not hidden behind a "Batch details" sheet that
 * asks the vendor to open a dialog to set two numbers.
 *
 * The sample button runs the real model on a bundled photograph, so a visitor can
 * see the whole loop without hunting for a file.
 */

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { apiGet, apiPostPhoto, apiPost, ApiError, asDataUrl, compressPhoto } from "../../api/client";
import type { Batch, ScanResult, Stage, VendorProfile } from "../../api/types";
import { STAGE_LABEL } from "../../lib/format";
import { Icon } from "../../design/Icon";
import { Button } from "../../design/Button";
import { Field, Input, Toggle } from "../../design/Field";
import { ConditionStamp } from "../../design/ConditionStamp";
import { Tag } from "../../design/Feedback";
import { useMoney } from "../../lib/currency";

const STAGES: Stage[] = ["fresh", "deteriorating", "severe"];

/**
 * The API's own quantity bounds (`BatchIn.qty_kg`: gt 0, le 10 000). The screen
 * mirrors them instead of choosing its own range, so a value the field accepts is
 * a value the server accepts.
 */
const MIN_QTY_KG = 0.5;
const MAX_QTY_KG = 10_000;

/** The server's own price bounds (`BatchIn.sale_price_rwf_per_kg`). */
const MAX_PRICE = 1_000_000;

function readQuantity(text: string): { value: number | null; error: string | null } {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return { value: null, error: null };
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { value: null, error: "Enter the weight as a number." };
  if (value <= 0) return { value: null, error: "The weight must be more than 0 kg." };
  if (value > MAX_QTY_KG) return { value: null, error: `That is more than ${MAX_QTY_KG} kg.` };
  if (value < MIN_QTY_KG) return { value: null, error: `Enter at least ${MIN_QTY_KG} kg.` };
  return { value, error: null };
}

function readPrice(text: string): { value: number | null; error: string | null } {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return { value: null, error: null };
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { value: null, error: "Enter the price as a number." };
  if (value <= 0) return { value: null, error: "The price must be more than 0." };
  if (value > MAX_PRICE) return { value: null, error: "That price is too high." };
  return { value, error: null };
}

function checkFailure(err: unknown): string {
  if (err instanceof ApiError && err.code === "model_unavailable") return "The photo check is not available right now.";
  if (err instanceof ApiError && err.code === "photo_unreadable") return "That photo could not be read.";
  return "The photo check did not answer.";
}

/** The short reason each condition carries under its name. */
const STAGE_HINT: Record<Stage, { icon: "leaf" | "warning" | "alert"; text: string }> = {
  fresh: { icon: "leaf", text: "Firm, even colour" },
  deteriorating: { icon: "warning", text: "Soft spots, wrinkles" },
  severe: { icon: "alert", text: "Spoiled, not sellable" },
};

type Phase = "empty" | "photo" | "analyzing" | "result";

export function ScanPage() {
  const money = useMoney();
  const [phase, setPhase] = useState<Phase>("empty");
  const [preview, setPreview] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [estimate, setEstimate] = useState<ScanResult | null>(null);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<Stage | null>(null);
  const [qtyText, setQtyText] = useState("20");
  const { value: parsedQty, error: qtyError } = readQuantity(qtyText);
  const [priceText, setPriceText] = useState("");
  const { value: parsedPrice, error: priceError } = readPrice(priceText);
  const [mold, setMold] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sampleBusy, setSampleBusy] = useState(false);
  const profile = useQuery({
    queryKey: ["vendor", "profile"],
    queryFn: () => apiGet<VendorProfile>("/vendors/me"),
    staleTime: 60_000,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const scan = useMutation({
    mutationFn: async (picked: File) => {
      const compressed = await compressPhoto(picked);
      return apiPostPhoto<ScanResult>("/scan", compressed, "batch.jpg");
    },
    onMutate: () => {
      setPhase("analyzing");
      setEstimate(null);
      setCheckNote(null);
      setConfirmed(null);
      setError(null);
    },
    onSuccess: (data) => {
      setEstimate(data);
      setPhase("result");
    },
    onError: (err) => {
      setCheckNote(checkFailure(err));
      setPhase("result");
    },
  });

  const addToStock = useMutation({
    mutationFn: async () => {
      if (!confirmed) throw new Error("Choose the condition first.");
      const condition = estimate
        ? {
            stage_probs: estimate.stage_probs,
            confirmed_stage: confirmed,
            photo_thumb: file ? await asDataUrl(file) : undefined,
          }
        : { stage_override: confirmed };
      return apiPost<Batch>("/batches", {
        ...condition,
        qty_kg: parsedQty,
        ...(parsedPrice !== null ? { sale_price_rwf_per_kg: parsedPrice } : {}),
        mold_flag: mold,
      });
    },
    onSuccess: async (batch) => {
      await queryClient.invalidateQueries({ queryKey: ["batches"] });
      navigate(`/batch/${batch.batch_id}`);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "batch_unconfirmed") {
        setError("Confirm the condition first: choose what the tomatoes are like.");
      } else if (err instanceof ApiError && err.code === "photo_too_large") {
        setError("That photo is too large to keep. Try again in better light, or add the batch without it.");
      } else if (err instanceof ApiError && err.code === "photo_unreadable") {
        setError("That photo couldn't be stored. Try a different one, or add the batch without it.");
      } else {
        setError("Couldn't add this batch. Check the quantity and try again.");
      }
    },
  });

  function pick(chosen: File | null) {
    if (!chosen) return;
    setFile(chosen);
    setPreview(URL.createObjectURL(chosen));
    setPhase("photo");
    scan.mutate(chosen);
  }

  /** Run the real model on the bundled photograph. No mock result. */
  async function useSample() {
    if (sampleBusy || scan.isPending) return;
    setSampleBusy(true);
    setError(null);
    try {
      const response = await fetch("/sample/tomatoes.jpg");
      if (!response.ok) throw new Error("sample");
      const blob = await response.blob();
      pick(new File([blob], "sample-tomatoes.jpg", { type: blob.type || "image/jpeg" }));
    } catch {
      setError("The sample photo could not be loaded. Take a photo instead.");
    } finally {
      setSampleBusy(false);
    }
  }

  const analyzing = phase === "analyzing";
  const showResult = phase === "result" || analyzing;
  const inconclusive = estimate !== null && estimate.top_stage === null;
  const checkFailed = showResult && phase === "result" && !estimate;

  function confirmationStatus(): string | null {
    if (!confirmed) return null;
    if (!estimate) return `Entered by hand: ${STAGE_LABEL[confirmed]}. No photo check was used.`;
    if (estimate.top_stage === null) {
      return `You confirmed ${STAGE_LABEL[confirmed]}. The photo check could not assess the produce.`;
    }
    if (confirmed === estimate.top_stage) {
      return `You confirmed ${STAGE_LABEL[confirmed]}, as the photo check estimated.`;
    }
    return `You confirmed ${STAGE_LABEL[confirmed]}. The photo check estimated ${STAGE_LABEL[estimate.top_stage]}. Your choice is used.`;
  }
  const status = confirmationStatus();
  const canAdd = confirmed !== null && parsedQty !== null && priceError === null;
  const ctaLabel = addToStock.isPending
    ? "Opening the move…"
    : parsedQty !== null
      ? `See the best move for ${parsedQty.toLocaleString("en-GB")} kg`
      : "See the best move";
  const savedPrice = profile.data?.default_sale_price_rwf_per_kg;
  const examplePrice = profile.data?.example_sale_price_rwf_per_kg;
  const allSells = parsedPrice !== null && parsedQty !== null ? parsedPrice * parsedQty : null;

  return (
    <section aria-labelledby="scan-heading" className="mx-auto flex w-full max-w-[74rem] flex-col gap-7">
      <header className="flex flex-col gap-2 border-b border-ink pb-5">
        <div className="min-w-0">
          <p className="eyebrow text-tomato-ink">New entry · 01</p>
          <h1
            id="scan-heading"
            className="mt-2 font-display text-[2.5rem] leading-[0.95] font-medium text-ink sm:text-[3.25rem]"
          >
            Scan a batch
          </h1>
          <p className="mt-2 max-w-[46ch] text-[0.9375rem] leading-relaxed text-ink-2">
            One photo. You confirm what you see. The ledger prices every way to move it.
          </p>
        </div>
      </header>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        aria-label="Photo of the tomato batch"
        onChange={(event) => pick(event.target.files?.[0] ?? null)}
      />

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:gap-10">
        {/* ── the photograph and the estimate ───────────────────────────────── */}
        <div className="flex flex-col gap-4">
          <figure className="border border-ink bg-surface p-2">
            <div className="relative overflow-hidden border border-rule bg-sunk/40">
              {preview ? (
                <>
                  <img
                    src={preview}
                    alt="The batch you photographed"
                    className="aspect-[4/3] w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => inputRef.current?.click()}
                    className="absolute right-3 top-3 inline-flex min-h-11 items-center gap-1.5 border border-ink bg-surface/95 px-3 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-ink transition-colors hover:bg-paper"
                  >
                    <Icon name="camera" size={15} strokeWidth={2} />
                    Replace
                  </button>
                </>
              ) : (
                <div className="flex aspect-[4/3] flex-col items-center justify-center gap-5 px-6 py-8 text-center">
                  <span
                    aria-hidden="true"
                    className="flex h-16 w-16 items-center justify-center border border-ink text-ink"
                  >
                    <Icon name="camera" size={27} strokeWidth={1.6} />
                  </span>
                  <div>
                    <p className="font-display text-[1.75rem] leading-none text-ink">Photograph the tomatoes</p>
                    <p className="mt-2 text-[0.8125rem] text-ink-3">Fill the frame. Good light.</p>
                  </div>
                  <div className="flex w-full max-w-[17rem] flex-col gap-2">
                    <Button variant="primary" size="lg" icon="camera" onClick={() => inputRef.current?.click()} full>
                      Take a photo
                    </Button>
                    <Button variant="quiet" size="md" loading={sampleBusy} onClick={() => void useSample()}>
                      {sampleBusy ? "Loading sample…" : "Try a sample"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
            <figcaption className="flex items-center justify-between gap-3 px-1 pt-2.5 text-[0.6875rem] font-semibold uppercase tracking-[0.1em] text-ink-3">
              <span>{file ? file.name : "No photograph"}</span>
              <span>{preview ? "Ready" : "Photo optional"}</span>
            </figcaption>
          </figure>

          {showResult ? (
            <div aria-label="Photo check result" className="border-l-2 border-brand bg-surface py-3.5 pl-4 pr-3">
              {analyzing ? (
                <div role="status" className="flex flex-col gap-3 py-1">
                  <p className="text-[0.8125rem] font-semibold uppercase tracking-[0.08em] text-ink-2">
                    Checking your tomatoes…
                  </p>
                  <span className="block h-1.5 w-2/3 animate-pulse bg-sunk" />
                  <span className="block h-1.5 w-full animate-pulse bg-sunk" />
                </div>
              ) : estimate && estimate.top_stage !== null ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <ConditionStamp stage={estimate.top_stage} />
                      <span className="text-[0.75rem] font-medium text-ink-3">
                        {Math.round(estimate.confidence * 100)}% sure
                      </span>
                    </div>
                    <Tag tone="caution">AI estimate</Tag>
                  </div>
                  <ConfidenceMeter value={estimate.confidence} />
                  <p className="text-[0.875rem] leading-relaxed text-ink-2">{estimate.note}</p>
                  <p className="flex items-start gap-1.5 text-[0.75rem] leading-relaxed text-ink-3">
                    <Icon name="info" size={13} className="mt-[2px] shrink-0" />
                    <span>It does not decide anything until you confirm the condition.</span>
                  </p>
                </div>
              ) : estimate ? (
                <div className="flex items-start gap-2.5" role="alert">
                  <Icon name="warning" size={17} className="mt-[2px] shrink-0 text-amber-ink" />
                  <div className="min-w-0">
                    <p className="font-display text-[1.25rem] leading-tight text-ink">
                      The photo check could not assess this batch confidently.
                    </p>
                    <p className="mt-1 text-[0.875rem] leading-relaxed text-ink-2">
                      Look at the tomatoes yourself and choose below. The light, the angle, or a
                      condition the model has not seen before can all do this.
                    </p>
                  </div>
                </div>
              ) : (
                <div role="alert" className="flex items-start gap-2.5">
                  <Icon name="alert" size={17} className="mt-[2px] shrink-0 text-brick-ink" />
                  <div>
                    <p className="text-[0.9375rem] font-semibold text-ink">{checkNote}</p>
                    <p className="mt-0.5 text-[0.8125rem] text-ink-2">You can still enter the condition by hand.</p>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {estimate?.needs_human_check || checkFailed || inconclusive ? (
            <Button variant="secondary" size="md" icon="camera" onClick={() => inputRef.current?.click()} className="self-start">
              {inconclusive ? "Take a clearer photo" : "Retake photo"}
            </Button>
          ) : null}
        </div>

        {/* ── the vendor's decision and the crate ───────────────────────────── */}
        <div className="flex flex-col gap-6">
          <section aria-labelledby="condition-heading" className="sheet" role="group">
            <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-2 sm:px-5">
              <div>
                <p className="eyebrow text-tomato-ink">02 · Condition</p>
                <h2 id="condition-heading" className="mt-1.5 font-display text-[1.75rem] leading-none text-ink">
                  What do you see?
                </h2>
              </div>
              {confirmed ? <ConditionStamp stage={confirmed} size="sm" /> : null}
            </div>
            <p className="px-4 pb-3 text-[0.8125rem] text-ink-3 sm:px-5">
              {estimate ? "Your choice is what the engine uses." : "No photo? Choose the condition and add it by hand."}
            </p>

            <div className="border-t border-rule">
              {STAGES.map((stage) => {
                const active = confirmed === stage;
                const hint = STAGE_HINT[stage];
                return (
                  <button
                    key={stage}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setConfirmed(stage)}
                    className={`flex min-h-[4rem] w-full items-center gap-3 border-b border-rule px-4 py-3 text-left transition-colors last:border-b-0 sm:px-5 ${
                      active ? "bg-brand-tint/80" : "hover:bg-sunk/50"
                    }`}
                  >
                    <span
                      className={`flex h-10 w-10 shrink-0 items-center justify-center border ${
                        stage === "fresh"
                          ? "border-brand/40 bg-brand-tint text-brand"
                          : stage === "deteriorating"
                            ? "border-amber/50 bg-amber-tint text-amber-ink"
                            : "border-brick/40 bg-brick-tint text-brick-ink"
                      }`}
                    >
                      <Icon name={hint.icon} size={19} strokeWidth={1.9} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-display text-[1.375rem] leading-none text-ink">
                        {STAGE_LABEL[stage]}
                      </span>
                      <span className="mt-1 block text-[0.75rem] text-ink-3">{hint.text}</span>
                    </span>
                    <span
                      aria-hidden="true"
                      className={`flex h-6 w-6 shrink-0 items-center justify-center border ${
                        active ? "border-brand bg-brand text-paper" : "border-rule-strong bg-transparent"
                      }`}
                    >
                      {active ? <Icon name="check" size={14} strokeWidth={2.6} /> : null}
                    </span>
                  </button>
                );
              })}
            </div>

            {status ? (
              <p role="status" className="flex items-start gap-2 border-t border-rule bg-brand-tint/50 px-4 py-3 text-[0.8125rem] leading-snug text-ink-2 sm:px-5">
                <Icon name="check" size={14} strokeWidth={2.2} className="mt-[2px] shrink-0 text-brand" />
                <span>{status}</span>
              </p>
            ) : null}
          </section>

          <section aria-labelledby="crate-heading" className="sheet">
            <div className="px-4 pt-4 pb-3 sm:px-5">
              <p className="eyebrow text-tomato-ink">03 · The crate</p>
              <h2 id="crate-heading" className="mt-1.5 font-display text-[1.75rem] leading-none text-ink">
                Weight and price
              </h2>
            </div>

            <div className="grid gap-x-6 gap-y-3 border-t border-rule px-4 pt-4 sm:px-5 xl:grid-cols-2">
              <Field
                label="Weight"
                htmlFor="scan-qty"
                suffix={<span className="font-sans text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-ink-3">kg</span>}
                error={qtyError ?? undefined}
                hint={`${MIN_QTY_KG}–${MAX_QTY_KG} kg`}
              >
                <Input
                  id="scan-qty"
                  type="number"
                  inputMode="decimal"
                  min={MIN_QTY_KG}
                  max={MAX_QTY_KG}
                  step="0.5"
                  value={qtyText}
                  onChange={(event) => setQtyText(event.target.value)}
                  onBlur={() => {
                    if (parsedQty === null && qtyText.trim() === "") setQtyText("20");
                  }}
                  aria-label="Quantity in kilograms"
                  invalid={qtyError !== null}
                  className="figure pr-9 text-[1.75rem]"
                />
              </Field>

              <Field
                label="Your price / kg"
                htmlFor="scan-price"
                suffix={<span className="font-sans text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-ink-3">RWF</span>}
                error={priceError ?? undefined}
                hint={
                  parsedPrice !== null
                    ? `If all sells: ${(parsedPrice * (parsedQty ?? 0)).toLocaleString("en-GB")} RWF`
                    : savedPrice
                      ? `Saved: ${savedPrice.toLocaleString("en-GB")} RWF/kg`
                      : "Optional"
                }
              >
                <Input
                  id="scan-price"
                  type="number"
                  inputMode="decimal"
                  min={1}
                  max={MAX_PRICE}
                  step="1"
                  value={priceText}
                  onChange={(event) => setPriceText(event.target.value)}
                  placeholder={savedPrice ? String(savedPrice) : String(examplePrice ?? "")}
                  aria-label="Selling price per kilogram"
                  invalid={priceError !== null}
                  className="figure pr-10 text-[1.75rem]"
                />
              </Field>
            </div>

            {allSells !== null ? (
              <div className="mx-4 mt-2 flex items-baseline justify-between gap-3 border-t border-rule py-3 sm:mx-5">
                <span className="eyebrow text-ink-3">If the whole crate sells</span>
                <span className="figure tabular text-[1.5rem] leading-none text-brand">{money(allSells)}</span>
              </div>
            ) : (
              <p className="mx-4 mt-2 border-t border-rule py-3 text-[0.75rem] leading-relaxed text-ink-3 sm:mx-5">
                No price entered: the ledger values the crate at{" "}
                {examplePrice ? `${examplePrice.toLocaleString("en-GB")} RWF/kg` : "its example price"}.
              </p>
            )}

            <div className="mx-4 border-t border-rule py-1 sm:mx-5">
              <Toggle checked={mold} onChange={setMold} label="Visible mold" hint="Changes which buyers will take it." />
            </div>
          </section>

          {error ? (
            <p
              role="alert"
              className="flex items-start gap-2 border-l-2 border-brick bg-brick-tint/70 px-3.5 py-3 text-[0.8125rem] font-medium text-brick-ink"
            >
              <Icon name="alert" size={15} className="mt-[2px] shrink-0" />
              {error}
            </p>
          ) : null}

          <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 -mx-4 border-t border-rule bg-paper/95 px-4 py-2.5 lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0">
            <Button
              variant="primary"
              size="lg"
              full
              disabled={!canAdd}
              loading={addToStock.isPending}
              onClick={() => addToStock.mutate()}
              iconAfter="arrow-right"
            >
              {ctaLabel}
            </Button>
            <p className="mt-1.5 text-center text-[0.6875rem] uppercase tracking-[0.08em] text-ink-3">
              Adds the crate to your stock, then opens its move
            </p>
          </div>

          <div className="flex flex-col gap-1 border-t border-rule pt-3">
            <p className="flex items-start gap-1.5 text-[0.75rem] leading-relaxed text-ink-3">
              <Icon name="info" size={13} className="mt-[2px] shrink-0" />
              <span>The photo check is a visual estimate, not a food-safety assessment.</span>
            </p>
            <Link
              to="/method"
              className="inline-flex min-h-11 w-fit items-center text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-tomato-ink underline decoration-tomato/30 underline-offset-4"
            >
              How this works
            </Link>
          </div>
        </div>
      </div>

      {file ? <span className="sr-only">Selected photo: {file.name}</span> : null}
    </section>
  );
}

/** A hairline confidence meter: the number is the signal, the bar is the aid. */
function ConfidenceMeter({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  return (
    <div
      className="h-1.5 w-full border border-rule-strong bg-surface p-px"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="How sure the AI is"
    >
      <div className="h-full bg-brand transition-[width]" style={{ width: `${pct}%` }} />
    </div>
  );
}
