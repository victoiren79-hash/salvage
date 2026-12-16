import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { apiGet, apiPostPhoto, apiPost, ApiError, asDataUrl, compressPhoto } from "../../api/client";
import type { Batch, ScanResult, Stage, VendorProfile } from "../../api/types";
import { STAGE_LABEL } from "../../lib/format";
import { Icon } from "../../design/Icon";
import { Button } from "../../design/Button";
import { Field, Input, Toggle } from "../../design/Field";
import { Dialog } from "../../design/Dialog";
import { ConditionStamp } from "../../design/ConditionStamp";
import { Unit } from "../../design/Type";
import { Tag } from "../../design/Feedback";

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

/** The short reason each condition card carries under its name. */
const STAGE_HINT: Record<Stage, { icon: "leaf" | "warning" | "alert"; text: string }> = {
  fresh: { icon: "leaf", text: "Firm, even colour" },
  deteriorating: { icon: "warning", text: "Soft spots, wrinkles" },
  severe: { icon: "alert", text: "Spoiled, not sellable" },
};

type Phase = "empty" | "photo" | "analyzing" | "result";

/**
 * Photo -> estimate -> vendor confirmation -> the move.
 *
 * The estimate is shown, never chosen. Nothing is sent until the vendor taps a
 * condition. The sample button runs the real model on a bundled photograph, so a
 * visitor can see the whole loop in two taps without hunting for a file.
 *
 * The success path opens the recommendation, not the stock list: the best move is
 * the product, and it should be the next thing the vendor sees.
 */
export function ScanPage() {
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
  const [detailsOpen, setDetailsOpen] = useState(false);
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

  return (
    <section aria-labelledby="scan-heading" className="mx-auto flex w-full max-w-[62rem] flex-col gap-6">
      <header className="flex flex-col gap-1.5">
        <h1 id="scan-heading" className="text-[1.875rem] leading-[1.05] font-semibold text-ink sm:text-[2.125rem]">
          Scan a batch
        </h1>
        <p className="max-w-[42ch] text-[0.9375rem] leading-relaxed text-ink-2">
          One photo. Confirm what you see. Get the move that earns the most.
        </p>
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

      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] md:gap-6">
        {/* ── the photo and the estimate ───────────────────────────────────── */}
        <div className="flex flex-col gap-4">
          <div className="card overflow-hidden">
            {preview ? (
              <div className="relative">
                <img src={preview} alt="The batch you photographed" className="h-[15rem] w-full object-cover sm:h-[20rem]" />
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="absolute right-3 top-3 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-ink/60 px-3.5 text-[0.8125rem] font-semibold text-white backdrop-blur-md transition-colors hover:bg-ink/80"
                >
                  <Icon name="camera" size={16} strokeWidth={2} />
                  Replace
                </button>
              </div>
            ) : (
              <div className="flex min-h-[15rem] flex-col items-center justify-center gap-4 px-6 py-8 text-center sm:min-h-[20rem]">
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brand-tint text-brand">
                  <Icon name="camera" size={29} strokeWidth={1.8} />
                </span>
                <div>
                  <p className="text-[1.125rem] font-semibold text-ink">Photograph the tomatoes</p>
                  <p className="mt-1 text-[0.875rem] text-ink-3">Fill the frame. Good light.</p>
                </div>
                <div className="mt-1 flex w-full max-w-[18rem] flex-col items-center gap-1.5">
                  <Button
                    variant="primary"
                    size="lg"
                    icon="camera"
                    onClick={() => inputRef.current?.click()}
                    full
                  >
                    Take a photo
                  </Button>
                  <Button
                    variant="quiet"
                    size="md"
                    loading={sampleBusy}
                    onClick={() => void useSample()}
                  >
                    Try a sample
                  </Button>
                </div>
              </div>
            )}
          </div>

          {showResult ? (
            <div className="card p-4" aria-label="Photo check result">
              {analyzing ? (
                <div role="status" className="flex flex-col gap-3 py-1">
                  <p className="text-[0.9375rem] font-semibold text-ink">Checking your tomatoes…</p>
                  <span className="block h-2 w-2/3 animate-pulse rounded-full bg-sunk" />
                  <span className="block h-2 w-full animate-pulse rounded-full bg-sunk" />
                </div>
              ) : estimate && estimate.top_stage !== null ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <ConditionStamp stage={estimate.top_stage} />
                      <span className="text-[0.8125rem] font-medium text-ink-3">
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
                <div className="flex flex-col gap-3">
                  <div className="flex items-start gap-2.5" role="alert">
                    <Icon name="warning" size={18} className="mt-[2px] shrink-0 text-amber-ink" />
                    <div className="min-w-0">
                      <p className="text-[0.9375rem] font-semibold text-ink">
                        The photo check could not assess this batch confidently.
                      </p>
                      <p className="mt-1 text-[0.875rem] leading-relaxed text-ink-2">
                        Look at the tomatoes yourself and choose below. The light, the angle, or a
                        condition the model has not seen before can all do this.
                      </p>
                    </div>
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
            <Button
              variant="secondary"
              icon="camera"
              onClick={() => inputRef.current?.click()}
              className="self-start"
            >
              {inconclusive ? "Take a clearer photo" : "Retake photo"}
            </Button>
          ) : null}
        </div>

        {/* ── the vendor's decision and the batch details ─────────────────── */}
        <div className="flex flex-col gap-4">
          <div className="card overflow-hidden">
            <div role="group" aria-labelledby="condition-heading">
              <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
                <h2 id="condition-heading" className="text-[1.0625rem] font-semibold text-ink">
                  What do you see?
                </h2>
                {confirmed ? <ConditionStamp stage={confirmed} size="sm" /> : null}
              </div>
              <p className="px-4 pb-2 text-[0.8125rem] text-ink-3">
                {estimate ? "Your choice is what the engine uses." : "No photo? Choose the condition and add it by hand."}
              </p>

              <div className="divide-y divide-rule border-t border-rule">
                {STAGES.map((stage) => {
                  const active = confirmed === stage;
                  const hint = STAGE_HINT[stage];
                  return (
                    <button
                      key={stage}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setConfirmed(stage)}
                      className={`flex min-h-[3.5rem] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                        active ? "bg-brand-tint/70" : "hover:bg-sunk/70"
                      }`}
                    >
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                          stage === "fresh"
                            ? "bg-brand-tint text-brand"
                            : stage === "deteriorating"
                              ? "bg-amber-tint text-amber-ink"
                              : "bg-brick-tint text-brick-ink"
                        }`}
                      >
                        <Icon name={hint.icon} size={18} strokeWidth={1.9} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[0.9375rem] font-semibold text-ink">{STAGE_LABEL[stage]}</span>
                        <span className="mt-0.5 block text-[0.75rem] text-ink-3">{hint.text}</span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={`flex h-[1.375rem] w-[1.375rem] shrink-0 items-center justify-center rounded-full ${
                          active ? "bg-brand text-white" : "border border-rule-strong bg-transparent"
                        }`}
                      >
                        {active ? <Icon name="check" size={13} strokeWidth={2.6} /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>

              {status ? (
                <p role="status" className="flex items-start gap-2 px-4 py-3 text-[0.8125rem] leading-snug text-ink-2">
                  <Icon name="check" size={15} strokeWidth={2.2} className="mt-[1px] shrink-0 text-brand" />
                  <span>{status}</span>
                </p>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDetailsOpen(true)}
            className="card flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-sunk/40"
          >
            <span className="min-w-0">
              <span className="block text-[0.875rem] font-semibold text-ink">Batch details</span>
              <span className="mt-0.5 block truncate text-[0.75rem] text-ink-3">
                {parsedQty !== null ? `${parsedQty.toLocaleString("en-GB")} kg` : "Weight needed"}
                {" · "}
                {parsedPrice !== null
                  ? `${parsedPrice.toLocaleString("en-GB")} RWF/kg`
                  : profile.data?.default_sale_price_rwf_per_kg
                    ? "your saved price"
                    : "example price"}
                {mold ? " · mold" : ""}
              </span>
            </span>
            <span className="shrink-0 text-[0.8125rem] font-semibold text-brand">Edit</span>
          </button>

          {error ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-[14px] bg-brick-tint px-3.5 py-3 text-[0.8125rem] font-medium text-brick-ink"
            >
              <Icon name="alert" size={15} className="mt-[2px] shrink-0" />
              {error}
            </p>
          ) : null}

          <div className="fixed inset-x-0 bottom-[calc(3.625rem+env(safe-area-inset-bottom))] z-30 border-t border-rule/70 bg-paper/85 px-4 py-2.5 backdrop-blur-xl lg:static lg:inset-auto lg:z-auto lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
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
          </div>

          <div className="flex flex-col gap-3 pb-16 lg:pb-0">
            <p className="flex items-start justify-center gap-1.5 text-center text-[0.75rem] leading-relaxed text-ink-3">
              <Icon name="info" size={13} className="mt-[2px] shrink-0" />
              <span>The photo check is a visual estimate, not a food-safety assessment.</span>
            </p>
            <Link
              to="/method"
              className="mx-auto inline-flex min-h-11 items-center text-[0.75rem] font-semibold text-brand underline decoration-brand/25 underline-offset-4 hover:decoration-brand"
            >
              How this works
            </Link>
          </div>
        </div>
      </div>

      <Dialog
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        title="Batch details"
        ariaLabel="Batch details"
        description="The weight and price the recommendation is valued at."
        footer={
          <Button variant="primary" size="lg" full onClick={() => setDetailsOpen(false)}>
            Done
          </Button>
        }
      >
        <div className="flex flex-col gap-4 pb-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Weight"
              htmlFor="scan-qty"
              suffix={<Unit>kg</Unit>}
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
                className="figure pr-9"
              />
            </Field>

            <Field
              label="Your price / kg"
              htmlFor="scan-price"
              suffix={<Unit>RWF</Unit>}
              error={priceError ?? undefined}
              hint={
                parsedPrice !== null
                  ? `If all sells: ${(parsedPrice * (parsedQty ?? 0)).toLocaleString("en-GB")} RWF`
                  : profile.data?.default_sale_price_rwf_per_kg
                    ? `Saved: ${profile.data.default_sale_price_rwf_per_kg.toLocaleString("en-GB")} RWF/kg`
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
                placeholder={
                  profile.data?.default_sale_price_rwf_per_kg
                    ? String(profile.data.default_sale_price_rwf_per_kg)
                    : String(profile.data?.example_sale_price_rwf_per_kg ?? "")
                }
                aria-label="Selling price per kilogram"
                invalid={priceError !== null}
                className="figure pr-11"
              />
            </Field>
          </div>

          <div className="border-t border-rule pt-1">
            <Toggle
              checked={mold}
              onChange={setMold}
              label="Visible mold"
              hint="Changes which buyers will take it."
            />
          </div>
        </div>
      </Dialog>

      {file ? <span className="sr-only">Selected photo: {file.name}</span> : null}
    </section>
  );
}

/** A hairline confidence meter: the number is the signal, the bar is the aid. */
function ConfidenceMeter({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-sunk"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="How sure the AI is"
    >
      <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${pct}%` }} />
    </div>
  );
}
