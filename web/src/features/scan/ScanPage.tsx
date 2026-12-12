import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { apiPostPhoto, apiPost, ApiError, asDataUrl, compressPhoto } from "../../api/client";
import type { Batch, ScanResult, Stage } from "../../api/types";
import { ConfidenceBar } from "../../components/ConfidenceBar";
import { StageChip } from "../../components/StageChip";
import { STAGE_LABEL } from "../../lib/format";

const STAGES: Stage[] = ["fresh", "deteriorating", "severe"];

/**
 * The API's own quantity bounds (`BatchIn.qty_kg`: gt 0, le 10 000). The screen
 * mirrors them instead of choosing its own range, so a value the field accepts is
 * a value the server accepts -- and a batch too small or too large to record says
 * so before the vendor taps, not as a 422 afterwards.
 */
const MIN_QTY_KG = 0.5;
const MAX_QTY_KG = 10_000;
const PRESET_KG = [4, 10, 20, 50, 100, 250];

/** Parse the field's text into a quantity, or explain why it is not usable yet. */
function readQuantity(text: string): { value: number | null; error: string | null } {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return { value: null, error: null }; // still typing: no error yet
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { value: null, error: "Enter the weight as a number." };
  if (value <= 0) return { value: null, error: "The weight must be more than 0 kg." };
  if (value > MAX_QTY_KG) return { value: null, error: `That is more than ${MAX_QTY_KG} kg.` };
  if (value < MIN_QTY_KG) return { value: null, error: `Enter at least ${MIN_QTY_KG} kg.` };
  return { value, error: null };
}

type Phase = "empty" | "photo" | "analyzing" | "result";

/** What to say when the photo check gave no estimate, by the server's own code. */
function checkFailure(err: unknown): string {
  if (err instanceof ApiError && err.code === "model_unavailable") return "The photo check is not available right now.";
  if (err instanceof ApiError && err.code === "photo_unreadable") return "That photo could not be read.";
  return "The photo check did not answer.";
}

/**
 * Photo -> the photo check's estimate -> the vendor confirms a condition -> stock.
 *
 * The estimate is shown, never chosen: no condition is selected until the vendor
 * taps one, and nothing is sent until they have. The server refuses a batch that
 * arrives any other way (`batch_unconfirmed`), so the off button is not the only guard.
 */
export function ScanPage() {
  const [phase, setPhase] = useState<Phase>("empty");
  const [preview, setPreview] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  /** What the photo check estimated. Null when there was no usable photo check. */
  const [estimate, setEstimate] = useState<ScanResult | null>(null);
  /** Why there is no estimate, in the vendor's words. Null while there may still be one. */
  const [checkNote, setCheckNote] = useState<string | null>(null);
  /** The condition the vendor explicitly confirmed. Never filled in from the estimate. */
  const [confirmed, setConfirmed] = useState<Stage | null>(null);
  /** The quantity as typed. A string, so a half-finished entry is not coerced to 0. */
  const [qtyText, setQtyText] = useState("20");
  const { value: parsedQty, error: qtyError } = readQuantity(qtyText);
  const [mold, setMold] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const scan = useMutation({
    mutationFn: async (picked: File) => {
      const compressed = await compressPhoto(picked);
      return apiPostPhoto<ScanResult>("/scan", compressed, "batch.jpg");
    },
    onMutate: () => {
      // A new photo is a new estimate: the vendor's earlier choice does not carry over to it.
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
      // No estimate. The batch can still be entered by hand, on the vendor's own choice.
      setCheckNote(checkFailure(err));
      setPhase("result");
    },
  });

  const addToStock = useMutation({
    mutationFn: async () => {
      // Unreachable while nothing is chosen (the button is off); the server refuses it as well.
      if (!confirmed) throw new Error("Choose the condition first.");
      // The estimate and the confirmation travel as two fields. Neither stands in for the other.
      const condition = estimate
        ? {
            stage_probs: estimate.stage_probs,
            confirmed_stage: confirmed,
            // The bytes, not a `blob:` URL: a blob URL is local to this page load,
            // so the server could never read it and nothing was stored.
            photo_thumb: file ? await asDataUrl(file) : undefined,
          }
        : { stage_override: confirmed };
      return apiPost<Batch>("/batches", { ...condition, qty_kg: parsedQty, mold_flag: mold });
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

  const showResult = phase === "result" || phase === "analyzing";
  const unsure = estimate?.needs_human_check ?? false;
  const checkFailed = showResult && phase === "result" && !estimate;

  function confirmationStatus(): string | null {
    if (!confirmed) return null;
    if (!estimate) return `Entered by hand: ${STAGE_LABEL[confirmed]}. No photo check was used.`;
    if (confirmed === estimate.top_stage) {
      return `You confirmed ${STAGE_LABEL[confirmed]}, as the photo check estimated.`;
    }
    return `You confirmed ${STAGE_LABEL[confirmed]}. The photo check estimated ${STAGE_LABEL[estimate.top_stage]}. Your choice is used.`;
  }
  const status = confirmationStatus();

  return (
    <section aria-labelledby="scan-heading" className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 id="scan-heading" className="text-xl font-bold text-ink">
          Scan your tomatoes
        </h1>
        <p className="text-sm text-ink-muted">One batch per photo, in good light.</p>
      </header>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        aria-label="Photo of the tomato batch"
        style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}
        onChange={(event) => pick(event.target.files?.[0] ?? null)}
      />

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed border-line bg-card text-ink-muted"
      >
        {preview ? (
          <img src={preview} alt="The batch you photographed" className="h-40 w-full rounded-card object-cover" />
        ) : (
          <>
            <svg viewBox="0 0 24 24" className="h-10 w-10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 7h3l2-2h6l2 2h3v12H4z" strokeLinejoin="round" />
              <circle cx="12" cy="13" r="3.5" />
            </svg>
            <span className="text-sm font-semibold">Take a photo or upload</span>
          </>
        )}
      </button>

      {showResult ? (
        <div
          className="flex flex-col gap-3 rounded-card bg-paper p-4 shadow-sm ring-1 ring-line"
          aria-label="Photo check result"
        >
          {phase === "analyzing" ? (
            <div className="flex flex-col gap-2" role="status">
              <p className="text-sm font-semibold text-ink">Checking your tomatoes…</p>
              <div className="h-3 w-2/3 animate-pulse rounded bg-card" />
              <div className="h-2 w-full animate-pulse rounded bg-card" />
            </div>
          ) : estimate ? (
            <>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Photo check: AI estimate</p>
              <div className="flex items-center justify-between gap-2">
                <StageChip stage={estimate.top_stage} />
                {unsure ? <span className="text-xs font-semibold text-amber-deep">AI is unsure</span> : null}
              </div>
              <ConfidenceBar value={estimate.confidence} label="How sure the AI is" caution={unsure} />
              <p className="text-sm text-ink-muted">{estimate.note}</p>
              {unsure ? (
                // Amber tint with ink text, as the theme requires: amber-deep on amber fails contrast.
                <p
                  role="alert"
                  className="rounded-control border border-amber bg-amber/15 px-3 py-2 text-sm font-semibold text-ink"
                >
                  The AI is not sure. Look at the tomatoes and choose the condition yourself.
                </p>
              ) : null}
              <p className="text-xs text-ink-muted">
                It does not decide anything until you confirm the condition below.
              </p>
            </>
          ) : (
            <div role="alert" className="text-sm text-tomato-deep">
              <p>{checkNote}</p>
              <p className="mt-1">You can still enter the condition by hand below.</p>
            </div>
          )}
        </div>
      ) : null}

      {/* The fieldset is the group; its legend names it. The chips say which one is chosen through aria-pressed. */}
      <fieldset className="rounded-card bg-card p-4">
        <legend className="px-1 text-sm font-semibold text-ink">Confirm the condition</legend>
        <p className="text-sm text-ink-muted">
          {estimate
            ? "Look at the tomatoes, then choose their condition. Nothing is added until you do."
            : "Choose the condition you see."}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {STAGES.map((stage) => (
            <button
              key={stage}
              type="button"
              aria-pressed={confirmed === stage}
              onClick={() => setConfirmed(stage)}
              className={`min-h-tap rounded-control border px-3 text-xs font-semibold ${
                confirmed === stage ? "border-brand bg-brand text-white" : "border-line bg-paper text-ink"
              }`}
            >
              {STAGE_LABEL[stage]}
            </button>
          ))}
        </div>
        {status ? (
          <p role="status" className="mt-3 text-sm text-ink">
            {status}
          </p>
        ) : null}
      </fieldset>

      <fieldset className="rounded-card bg-card p-4">
        <legend className="px-1 text-sm font-semibold text-ink">Quantity</legend>
        {/*
          A real number field, because the ± buttons could not express the batch:
          a vendor with 4 kg needed sixteen taps and a vendor with 250 kg could not
          enter it at all. The presets cover the common sizes; the field accepts
          anything inside the API's own bounds (0 < kg <= 10 000), so the two agree
          rather than the screen imposing a second range.
        */}
        <div className="mt-2 flex items-end gap-2">
          <label className="flex flex-1 flex-col gap-1 text-xs text-ink-muted">
            <span>Weight of this batch</span>
            <span className="flex items-baseline gap-2">
              <input
                type="number"
                inputMode="decimal"
                min={MIN_QTY_KG}
                max={MAX_QTY_KG}
                step="0.5"
                value={qtyText}
                onChange={(event) => setQtyText(event.target.value)}
                onBlur={() => {
                  // Leaving the field with an unusable entry restores the last good
                  // value rather than leaving the button disabled with no way back.
                  if (parsedQty === null && qtyText.trim() === "") setQtyText("20");
                }}
                aria-label="Quantity in kilograms"
                aria-invalid={qtyError !== null}
                aria-describedby={qtyError ? "qty-error" : undefined}
                className={`tabular min-h-tap w-full rounded-control border bg-paper px-3 text-xl font-bold text-ink ${
                  qtyError ? "border-tomato" : "border-line"
                }`}
              />
              <span className="text-base font-semibold text-ink-muted">kg</span>
            </span>
          </label>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {PRESET_KG.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={parsedQty === preset}
              onClick={() => setQtyText(String(preset))}
              className={`min-h-tap rounded-control border px-3 text-xs font-semibold ${
                parsedQty === preset ? "border-brand bg-brand text-white" : "border-line bg-paper text-ink"
              }`}
            >
              {preset} kg
            </button>
          ))}
        </div>
        {qtyError ? (
          <p id="qty-error" role="alert" className="mt-2 text-sm font-semibold text-tomato-deep">
            {qtyError}
          </p>
        ) : (
          <p className="mt-2 text-xs text-ink-muted">Between {MIN_QTY_KG} and {MAX_QTY_KG} kg.</p>
        )}
      </fieldset>

      <label className="flex min-h-tap items-center justify-between gap-3 rounded-card bg-paper px-4 ring-1 ring-line">
        <span className="text-sm font-semibold text-ink">Any visible mold?</span>
        <input
          type="checkbox"
          checked={mold}
          onChange={(event) => setMold(event.target.checked)}
          className="h-6 w-6 accent-[#1F6F43]"
        />
      </label>

      {unsure || checkFailed ? (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="min-h-tap rounded-control border border-line bg-paper px-4 text-sm font-semibold text-brand-deep"
        >
          Retake photo
        </button>
      ) : null}
      <button
        type="button"
        disabled={addToStock.isPending || !confirmed || parsedQty === null}
        onClick={() => addToStock.mutate()}
        className="min-h-tap rounded-control bg-brand px-4 text-sm font-semibold text-white disabled:opacity-40"
      >
        {addToStock.isPending ? "Adding…" : "Confirm and add to stock"}
      </button>
      {error ? (
        <p role="alert" className="text-center text-sm text-tomato-deep">
          {error}
        </p>
      ) : null}
      <p className="text-center text-xs text-ink-muted">
        The photo check is a visual estimate, not a food-safety assessment.
      </p>
      {file ? <span className="sr-only">Selected photo: {file.name}</span> : null}
    </section>
  );
}
