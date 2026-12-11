import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { apiPostPhoto, apiPost, ApiError, compressPhoto } from "../../api/client";
import type { Batch, ScanResult, Stage } from "../../api/types";
import { ConfidenceBar } from "../../components/ConfidenceBar";
import { StageChip } from "../../components/StageChip";
import { STAGE_LABEL, STAGE_NOTE } from "../../lib/format";

const STAGES: Stage[] = ["fresh", "deteriorating", "severe"];

type Phase = "empty" | "photo" | "analyzing" | "result" | "error";

export function ScanPage() {
  const [phase, setPhase] = useState<Phase>("empty");
  const [preview, setPreview] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [qty, setQty] = useState(20);
  const [mold, setMold] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [override, setOverride] = useState<Stage | null>(null);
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
      setError(null);
      setOverride(null);
    },
    onSuccess: (data) => {
      setResult(data);
      setPhase("result");
    },
    onError: (err) => {
      setError(
        err instanceof ApiError && err.code === "model_unavailable"
          ? "The photo check is not available right now. Pick the stage by hand below."
          : "Couldn't read that photo. Try again in better light.",
      );
      setPhase("result");
    },
  });

  const addToStock = useMutation({
    mutationFn: () =>
      apiPost<Batch>("/batches", {
        stage_probs: override ? undefined : result?.stage_probs,
        stage_override: override ?? undefined,
        qty_kg: qty,
        mold_flag: mold,
        photo_thumb: preview ?? undefined,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["batches"] });
      navigate("/stock");
    },
    onError: () => setError("Couldn't add this batch. Check the quantity and try again."),
  });

  function pick(chosen: File | null) {
    if (!chosen) return;
    setFile(chosen);
    setPreview(URL.createObjectURL(chosen));
    setResult(null);
    setPhase("photo");
    scan.mutate(chosen);
  }

  const showResult = phase === "result" || phase === "analyzing";
  const low = result?.needs_human_check ?? false;
  const effectiveStage: Stage | null = override ?? result?.top_stage ?? null;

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
        <div className="flex flex-col gap-3 rounded-card bg-paper p-4 shadow-sm ring-1 ring-line">
          {phase === "analyzing" ? (
            <div className="flex flex-col gap-2" role="status">
              <p className="text-sm font-semibold text-ink">Checking your tomatoes…</p>
              <div className="h-3 w-2/3 animate-pulse rounded bg-card" />
              <div className="h-2 w-full animate-pulse rounded bg-card" />
            </div>
          ) : error && !result ? (
            <div role="alert" className="text-sm text-tomato-deep">
              {error}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                {effectiveStage ? <StageChip stage={effectiveStage} /> : null}
                {low ? (
                  <span className="text-xs font-semibold text-amber-deep">Needs a human check</span>
                ) : null}
              </div>
              {result ? (
                <>
                  <ConfidenceBar value={result.confidence} caution={low} />
                  <p className="text-sm text-ink-muted">{STAGE_NOTE[effectiveStage ?? result.top_stage]}</p>
                  <div className="text-xs text-ink-muted">
                    {override
                      ? "You set this stage by hand. The engine uses your choice."
                      : "Not the right stage? Tap one to override."}
                  </div>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Override the stage">
                    {STAGES.map((stage) => (
                      <button
                        key={stage}
                        type="button"
                        aria-pressed={effectiveStage === stage}
                        onClick={() => setOverride(stage)}
                        className={`min-h-tap rounded-control border px-3 text-xs font-semibold ${
                          effectiveStage === stage
                            ? "border-brand bg-brand text-white"
                            : "border-line bg-paper text-ink"
                        }`}
                      >
                        {STAGE_LABEL[stage]}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      <fieldset className="rounded-card bg-card p-4">
        <legend className="px-1 text-sm font-semibold text-ink">Quantity</legend>
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            aria-label="One kilogram less"
            onClick={() => setQty((value) => Math.max(1, value - 1))}
            className="min-h-tap min-w-tap rounded-control bg-paper text-2xl font-bold text-brand-deep"
          >
            −
          </button>
          <span className="tabular text-3xl font-bold text-ink">{qty} kg</span>
          <button
            type="button"
            aria-label="One kilogram more"
            onClick={() => setQty((value) => Math.min(1000, value + 1))}
            className="min-h-tap min-w-tap rounded-control bg-paper text-2xl font-bold text-brand-deep"
          >
            +
          </button>
        </div>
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

      {low ? (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="min-h-tap rounded-control bg-brand px-4 text-sm font-semibold text-white"
        >
          Retake photo
        </button>
      ) : null}
      <button
        type="button"
        disabled={addToStock.isPending || (!result && !override)}
        onClick={() => addToStock.mutate()}
        className="min-h-tap rounded-control bg-brand px-4 text-sm font-semibold text-white disabled:opacity-40"
      >
        {addToStock.isPending ? "Adding…" : "Add to stock"}
      </button>
      {error ? <p className="text-center text-sm text-tomato-deep">{error}</p> : null}
      <p className="text-center text-xs text-ink-muted">
        This is a visual check, not a food-safety test.
      </p>
      {file ? <span className="sr-only">Selected photo: {file.name}</span> : null}
    </section>
  );
}
