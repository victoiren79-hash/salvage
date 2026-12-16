import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { apiGet, apiPostPhoto, apiPost, ApiError, asDataUrl, compressPhoto } from "../../api/client";
import type { Batch, ScanResult, Stage, VendorProfile } from "../../api/types";
import { STAGE_LABEL } from "../../lib/format";
import { Icon } from "../../design/Icon";
import { Button } from "../../design/Button";
import { Choice, Field, Input, Toggle } from "../../design/Field";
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
const PRESET_KG = [4, 10, 20, 50, 100, 250];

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
 * Photo -> estimate -> vendor confirmation -> stock.
 *
 * The estimate is shown, never chosen. Nothing is sent until the vendor taps a
 * condition. The sample button runs the real model on a bundled photograph, so a
 * visitor can see the whole loop in two taps without hunting for a file.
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
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["batches"] });
      navigate("/stock");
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

  return (
    <section aria-labelledby="scan-heading" className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 id="scan-heading" className="text-[1.75rem] leading-tight text-ink sm:text-[2rem]">
          Scan a batch
        </h1>
        <p className="max-w-[46ch] text-[0.9375rem] leading-relaxed text-ink-2">
          One photo. You confirm the condition. SALVAGE tells you the best move.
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

      <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1.02fr)_minmax(0,0.98fr)] md:gap-5">
        {/* ── the photo and the estimate ───────────────────────────────────── */}
        <div className="flex flex-col gap-4">
          <div className="card overflow-hidden">
            {preview ? (
              <div className="relative">
                <img src={preview} alt="The batch you photographed" className="max-h-[24rem] w-full object-cover" />
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="absolute right-3 top-3 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-ink/75 px-3.5 text-[0.75rem] font-semibold text-white backdrop-blur-sm transition-colors hover:bg-ink"
                >
                  <Icon name="camera" size={15} />
                  Replace
                </button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3 px-5 py-10 text-center sm:py-14">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-tint text-brand">
                  <Icon name="camera" size={26} />
                </span>
                <div>
                  <p className="text-[1.0625rem] font-semibold text-ink">Photograph the tomatoes</p>
                  <p className="mt-0.5 text-[0.875rem] text-ink-3">Fill the frame. Good light.</p>
                </div>
                <div className="mt-1 flex w-full max-w-sm flex-col gap-2 sm:flex-row sm:justify-center">
                  <Button
                    variant="primary"
                    size="lg"
                    icon="camera"
                    onClick={() => inputRef.current?.click()}
                    className="sm:flex-1"
                  >
                    Take or upload photo
                  </Button>
                  <Button
                    variant="secondary"
                    size="lg"
                    loading={sampleBusy}
                    onClick={() => void useSample()}
                    className="sm:flex-1"
                  >
                    Try a sample
                  </Button>
                </div>
                <p className="text-[0.75rem] text-ink-3">No photo? Choose a condition below and add it by hand.</p>
              </div>
            )}
          </div>

          {showResult ? (
            <div className="card p-4" aria-label="Photo check result">
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="eyebrow text-ink-3">Photo check</span>
                <Tag tone="caution">AI estimate</Tag>
              </div>

              {analyzing ? (
                <div role="status" className="flex flex-col gap-2.5 py-1">
                  <p className="text-[0.9375rem] font-semibold text-ink">Checking your tomatoes…</p>
                  <span className="block h-2.5 w-2/3 animate-pulse rounded-full bg-sunk" />
                  <span className="block h-2.5 w-full animate-pulse rounded-full bg-sunk" />
                </div>
              ) : estimate && estimate.top_stage !== null ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ConditionStamp stage={estimate.top_stage} size="md" />
                    <span className="text-[0.8125rem] font-semibold text-ink-3">
                      {Math.round(estimate.confidence * 100)}% sure
                    </span>
                  </div>
                  <ConfidenceMeter value={estimate.confidence} />
                  <p className="text-[0.875rem] leading-relaxed text-ink-2">{estimate.note}</p>
                  <p className="text-[0.75rem] leading-relaxed text-ink-3">
                    It does not decide anything until you confirm the condition.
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
          <div className="card p-4">
            <div role="group" aria-labelledby="condition-heading" className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h2 id="condition-heading" className="text-[1.0625rem] font-bold text-ink">
                  Confirm the condition
                </h2>
                {confirmed ? <ConditionStamp stage={confirmed} size="sm" /> : null}
              </div>
              <p className="text-[0.8125rem] text-ink-3">
                {estimate ? "What do you see?" : "Choose the condition you see."}
              </p>

              <div className="grid grid-cols-3 gap-2">
                {STAGES.map((stage) => {
                  const active = confirmed === stage;
                  const hint = STAGE_HINT[stage];
                  return (
                    <button
                      key={stage}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setConfirmed(stage)}
                      className={`flex min-h-[6.5rem] flex-col items-center justify-center gap-1.5 rounded-[14px] border-2 px-2 py-3 text-center transition-all ${
                        active
                          ? "border-brand bg-brand-tint shadow-[0_0_0_3px_rgba(14,107,58,0.08)]"
                          : "border-rule bg-surface hover:border-rule-strong hover:bg-sunk/50"
                      }`}
                    >
                      <span
                        className={`flex h-9 w-9 items-center justify-center rounded-full ${
                          stage === "fresh"
                            ? "bg-brand-tint text-brand"
                            : stage === "deteriorating"
                              ? "bg-amber-tint text-amber-ink"
                              : "bg-brick-tint text-brick-ink"
                        }`}
                      >
                        <Icon name={hint.icon} size={18} />
                      </span>
                      <span className="text-[0.8125rem] leading-tight font-bold text-ink">
                        {STAGE_LABEL[stage]}
                      </span>
                      <span className="text-[0.6875rem] leading-tight text-ink-3">{hint.text}</span>
                    </button>
                  );
                })}
              </div>

              {status ? (
                <p role="status" className="flex items-start gap-2 rounded-[10px] bg-sunk/70 px-3 py-2 text-[0.8125rem] leading-snug text-ink-2">
                  <Icon name="check" size={15} className="mt-[1px] shrink-0 text-brand" />
                  <span>{status}</span>
                </p>
              ) : null}
            </div>
          </div>

          <div className="card flex flex-col gap-4 p-4">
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
                  className="figure pr-9 text-[1.125rem]"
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
                      : "Example price applies"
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
                  className="figure pr-11 text-[1.125rem]"
                />
              </Field>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PRESET_KG.map((preset) => (
                <Choice
                  key={preset}
                  pressed={parsedQty === preset}
                  onClick={() => setQtyText(String(preset))}
                  className="min-h-11 px-3 text-[0.75rem]"
                >
                  {preset} kg
                </Choice>
              ))}
            </div>

            <Toggle
              checked={mold}
              onChange={setMold}
              label="Any visible mold?"
              hint="Mold changes which buyers will take it."
            />
          </div>

          {error ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-[12px] border border-brick/30 bg-brick-tint px-3 py-2.5 text-[0.8125rem] font-medium text-brick-ink"
            >
              <Icon name="alert" size={15} className="mt-[2px] shrink-0" />
              {error}
            </p>
          ) : null}

          <div className="flex flex-col gap-2">
            <Button
              variant="primary"
              size="lg"
              full
              disabled={!canAdd}
              loading={addToStock.isPending}
              onClick={() => addToStock.mutate()}
              iconAfter="arrow-right"
            >
              {addToStock.isPending
                ? "Adding to stock…"
                : parsedQty !== null
                  ? `Add ${parsedQty.toLocaleString("en-GB")} kg to stock`
                  : "Add to stock"}
            </Button>
            <p className="flex items-start justify-center gap-1.5 text-center text-[0.75rem] leading-relaxed text-ink-3">
              <Icon name="info" size={13} className="mt-[2px] shrink-0" />
              <span>The photo check is a visual estimate, not a food-safety assessment.</span>
            </p>
            <Link
              to="/method"
              className="mx-auto inline-flex min-h-11 items-center text-[0.75rem] font-semibold text-brand underline decoration-brand/30 underline-offset-4 hover:decoration-brand"
            >
              How accurate is the photo check?
            </Link>
          </div>
        </div>
      </div>

      {file ? <span className="sr-only">Selected photo: {file.name}</span> : null}
    </section>
  );
}

/** A simple confidence bar: the number is the signal, the bar is the aid. */
function ConfidenceMeter({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-full bg-sunk"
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
