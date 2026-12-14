import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { apiGet, apiPostPhoto, apiPost, ApiError, asDataUrl, compressPhoto } from "../../api/client";
import type { Batch, ModelCard, ScanResult, Stage, VendorProfile } from "../../api/types";
import { STAGE_LABEL } from "../../lib/format";
import { Icon } from "../../design/Icon";
import { Button } from "../../design/Button";
import { Choice, Field, Input, Toggle } from "../../design/Field";
import { ConditionStamp } from "../../design/ConditionStamp";
import { FieldLabel, Figure, Unit } from "../../design/Type";
import { Notice, Tag } from "../../design/Feedback";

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

/**
 * The server's own price bounds (`BatchIn.sale_price_rwf_per_kg`: gt 0, le 1 000 000).
 * Mirrored so the field and the server agree, and a typo is caught before sending.
 */
const MAX_PRICE = 1_000_000;

/** Parse the price field, or explain why it is not usable yet. Empty is allowed. */
function readPrice(text: string): { value: number | null; error: string | null } {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return { value: null, error: null }; // no price: the default or example applies
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { value: null, error: "Enter the price as a number." };
  if (value <= 0) return { value: null, error: "The price must be more than 0." };
  if (value > MAX_PRICE) return { value: null, error: "That price is too high." };
  return { value, error: null };
}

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
 *
 * The screen is built as two columns on a desktop and one on a phone, and the
 * split is the argument: the left column is *what the app thinks*, marked as an
 * estimate and set on a sunken panel; the right column is *what the vendor
 * asserts*, marked as a confirmation and led by the action. The estimate is never
 * styled like a decision.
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
  /**
   * The selling price as typed. Empty means "use my saved price", which is the
   * common case; a vendor who charges one price for tomatoes should not retype it
   * for every crate.
   */
  const [priceText, setPriceText] = useState("");
  const { value: parsedPrice, error: priceError } = readPrice(priceText);
  const profile = useQuery({
    queryKey: ["vendor", "profile"],
    queryFn: () => apiGet<VendorProfile>("/vendors/me"),
    staleTime: 60_000,
  });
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
      return apiPost<Batch>("/batches", {
        ...condition,
        qty_kg: parsedQty,
        // Omitted when empty: the server then uses the saved price, and failing that
        // the example price, saying which in `sale_price_source`.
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

  const analyzing = phase === "analyzing";
  const showResult = phase === "result" || analyzing;
  /** True when the check answered but named no stage: no reading to show. */
  const inconclusive = estimate !== null && estimate.top_stage === null;
  const checkFailed = showResult && phase === "result" && !estimate;

  function confirmationStatus(): string | null {
    if (!confirmed) return null;
    if (!estimate) return `Entered by hand: ${STAGE_LABEL[confirmed]}. No photo check was used.`;
    if (estimate.top_stage === null) {
      // The check named nothing, so there is nothing to agree or disagree with.
      return `You confirmed ${STAGE_LABEL[confirmed]}. The photo check could not assess the produce.`;
    }
    if (confirmed === estimate.top_stage) {
      return `You confirmed ${STAGE_LABEL[confirmed]}, as the photo check estimated.`;
    }
    return `You confirmed ${STAGE_LABEL[confirmed]}. The photo check estimated ${STAGE_LABEL[estimate.top_stage]}. Your choice is used.`;
  }
  const status = confirmationStatus();

  return (
    <section aria-labelledby="scan-heading" className="flex flex-col gap-6">
      {/* ── title ─────────────────────────────────────────────────────────── */}
      <header className="flex flex-col gap-1 border-b border-rule pb-4">
        <h1
          id="scan-heading"
          className="font-display text-[1.75rem] leading-[1.1] -tracking-[0.02em] font-semibold text-ink md:text-[2.125rem]"
        >
          Scan your tomatoes
        </h1>
        <p className="max-w-[48ch] font-display text-[0.9375rem] leading-snug text-ink-3 italic">
          One batch per photo, in good light. The photo check gives an estimate; you
          confirm what the produce is actually like.
        </p>
      </header>

      {/*
        The file input is the real control, so it carries the label the tests and a
        screen reader look for. It is visually hidden and triggered by the plate
        below, which is a plain button with its own visible text.
      */}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        aria-label="Photo of the tomato batch"
        onChange={(event) => pick(event.target.files?.[0] ?? null)}
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-8">
        {/* ── left: the photograph and what the app thinks ─────────────────── */}
        <div className="flex flex-col gap-4">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className={`group relative flex w-full flex-col items-center justify-center overflow-hidden rounded-sm border border-dashed transition-colors ${
              preview
                ? "border-rule p-0"
                : "min-h-[13rem] gap-2.5 border-rule-strong bg-surface px-4 py-10 hover:border-brand-bright hover:bg-brand-tint/30"
            }`}
          >
            {preview ? (
              <>
                <img
                  src={preview}
                  alt="The batch you photographed"
                  className="max-h-[22rem] w-full object-cover"
                />
                <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-ink/55 py-1.5 text-[0.75rem] font-medium text-white backdrop-blur-[2px]">
                  <Icon name="camera" size={14} />
                  Replace photo
                </span>
              </>
            ) : (
              <>
                <span className="flex h-11 w-11 items-center justify-center rounded-full border border-rule-strong bg-paper text-ink-2 transition-colors group-hover:border-brand-bright group-hover:text-brand">
                  <Icon name="camera" size={21} />
                </span>
                <span className="text-[0.9375rem] font-semibold text-ink">
                  Take a photo or upload
                </span>
                <span className="text-[0.75rem] text-ink-3">
                  One batch, filling the frame
                </span>
              </>
            )}
          </button>

          {/* ── the photo check's estimate, marked as advisory ──────────────── */}
          {showResult ? (
            <div
              aria-label="Photo check result"
              className="rounded-sm border border-rule bg-sunk/60"
            >
              <div className="flex items-center justify-between gap-2 border-b border-rule px-4 py-2.5">
                <span className="eyebrow text-ink-3">Photo check</span>
                <Tag tone="caution">AI estimate</Tag>
              </div>

              {analyzing ? (
                <div role="status" className="flex flex-col gap-2.5 px-4 py-4">
                  <p className="text-[0.875rem] font-medium text-ink">Checking your tomatoes…</p>
                  <span className="block h-2 w-2/3 animate-pulse rounded-xs bg-rule" />
                  <span className="block h-2 w-full animate-pulse rounded-xs bg-rule" />
                  <span className="block h-2 w-1/2 animate-pulse rounded-xs bg-rule" />
                </div>
              ) : estimate && estimate.top_stage !== null ? (
                /*
                  A reading: the model is confident enough to name a stage. It is
                  still an estimate, and it is set in the sunken panel as the
                  app's opinion rather than the vendor's decision.
                */
                <div className="flex flex-col gap-3 px-4 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ConditionStamp stage={estimate.top_stage} />
                    <span className="text-[0.75rem] font-semibold text-ink-3">AI estimate</span>
                  </div>

                  <ConfidenceMeter value={estimate.confidence} />

                  <p className="text-[0.8125rem] leading-relaxed text-ink-2">{estimate.note}</p>

                  {/*
                    The sentence is load-bearing: it is the interface's promise that
                    the estimate is not a decision. It is set in the display italic,
                    as a standfirst, so it reads as a statement rather than a caption.
                  */}
                  <p className="border-t border-rule pt-2.5 font-display text-[0.8125rem] leading-relaxed text-ink-3 italic">
                    It does not decide anything until you confirm the condition below.
                  </p>
                </div>
              ) : estimate ? (
                /*
                  No reading. The model could not name a stage, and the screen must
                  not name one either: no stamp, no suggested condition, no
                  percentage printed as though it were the certainty of a label.
                  This is the case the vendor reported -- a fresh crate labelled
                  severely deteriorated at 44% -- and the honest answer is that the
                  app cannot tell.
                */
                <div className="flex flex-col gap-3 px-4 py-4">
                  <div className="flex items-start gap-2.5" role="alert">
                    <Icon name="warning" size={17} className="mt-[2px] shrink-0 text-amber-ink" />
                    <div className="min-w-0">
                      <p className="text-[0.9375rem] leading-snug font-semibold text-ink">
                        The photo check could not assess this batch confidently.
                      </p>
                      <p className="mt-1 text-[0.8125rem] leading-relaxed text-ink-2">
                        The photo is not clear enough for the app to name a condition. It may
                        be the light, the angle, or produce the model has not seen before.
                        Look at the tomatoes yourself and choose below.
                      </p>
                    </div>
                  </div>

                  <p className="border-t border-rule pt-2.5 font-display text-[0.8125rem] leading-relaxed text-ink-3 italic">
                    A confident photo check is still only an estimate. This one is not
                    confident, so it gives no condition at all.
                  </p>
                </div>
              ) : (
                <div role="alert" className="flex items-start gap-2.5 px-4 py-4">
                  <Icon name="alert" size={16} className="mt-[2px] shrink-0 text-brick-ink" />
                  <div>
                    <p className="text-[0.875rem] font-semibold text-ink">{checkNote}</p>
                    <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-ink-2">
                      You can still enter the condition by hand below.
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {estimate?.needs_human_check || checkFailed ? (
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

        {/* ── right: what the vendor asserts, then the action ──────────────── */}
        <div className="flex flex-col gap-5">
          {/*
            A group, not a `fieldset`/`legend` pair. A legend is laid out by the
            browser outside its fieldset's box, which put a full-width rule through
            the middle of the label and made the section head look struck through.
            `role="group"` with `aria-labelledby` gives the same grouping to a screen
            reader without the layout the platform imposes.
          */}
          <div role="group" aria-labelledby="condition-heading" className="flex flex-col gap-3">
            <h2 id="condition-heading" className="eyebrow border-b border-rule pb-2 text-ink-2">
              Confirm the condition
            </h2>
            <p className="max-w-[46ch] text-[0.8125rem] leading-relaxed text-ink-2">
              {estimate
                ? "Look at the tomatoes, then choose their condition. Nothing is added until you do."
                : "Choose the condition you see."}
            </p>

            {/*
              Three assertions, as ruled rows rather than pastel chips. Each row
              shows the stamp it would write, so the vendor sees the exact state
              they are about to assert. `aria-pressed` carries the choice; the
              filled bar and the check carry it visually; the label carries it in
              words. No state here is colour alone.
            */}
            <div className="mt-1 flex flex-col divide-y divide-rule rounded-sm border border-rule bg-surface">
              {STAGES.map((stage) => {
                const active = confirmed === stage;
                return (
                  <button
                    key={stage}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setConfirmed(stage)}
                    className={`group flex min-h-[3.25rem] items-center gap-3 px-3.5 py-2.5 text-left transition-colors first:rounded-t-sm last:rounded-b-sm ${
                      active ? "bg-brand-tint/70" : "hover:bg-sunk/50"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        active ? "border-brand bg-brand" : "border-rule-strong bg-paper"
                      }`}
                    >
                      {active ? <span className="h-1.5 w-1.5 rounded-full bg-on-brand" /> : null}
                    </span>
                    <ConditionStamp stage={stage} size="sm" />
                    {/*
                      The whole row is the control, and its accessible name must be
                      the condition itself. The trailing hint is therefore real DOM
                      but hidden from the accessibility tree — `aria-hidden` alone
                      is not enough because `textContent` still folds it into the
                      name, which is how the name became "FreshChoose". Rendering
                      it as a pseudo-element keeps the text out of the name
                      entirely while leaving it visible.
                    */}
                    <span
                      aria-hidden="true"
                      data-hint={active ? "Confirmed" : "Choose"}
                      className="ml-auto hidden shrink-0 text-[0.75rem] text-ink-3 after:content-[attr(data-hint)] sm:block"
                    />
                  </button>
                );
              })}
            </div>

            {status ? (
              <p role="status" className="flex items-start gap-2 text-[0.8125rem] leading-relaxed text-ink">
                <Icon name="check" size={15} className="mt-[2px] shrink-0 text-brand" />
                <span>{status}</span>
              </p>
            ) : null}
          </div>

          {/* ── quantity ────────────────────────────────────────────────────── */}
          <div role="group" aria-labelledby="quantity-heading" className="flex flex-col gap-3 border-t border-rule pt-5">
            <h2 id="quantity-heading" className="eyebrow border-b border-rule pb-2 text-ink-2">
              Quantity
            </h2>
            {/*
              A real number field. The ± buttons this replaces could not express the
              batch: a vendor with 4 kg needed sixteen taps and a vendor with 250 kg
              could not enter it at all. The presets cover the common sizes; the field
              accepts anything inside the API's own bounds, so the two agree rather
              than the screen imposing a second range.
            */}
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[8rem] flex-1">
                <Field
                  label="Weight of this batch"
                  htmlFor="scan-qty"
                  suffix={<Unit>kg</Unit>}
                  error={qtyError ?? undefined}
                  hint={`Between ${MIN_QTY_KG} and ${MAX_QTY_KG} kg.`}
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
                      // Leaving the field with an unusable entry restores the last good
                      // value rather than leaving the button disabled with no way back.
                      if (parsedQty === null && qtyText.trim() === "") setQtyText("20");
                    }}
                    aria-label="Quantity in kilograms"
                    invalid={qtyError !== null}
                    className="figure pr-9 text-[1.25rem]"
                  />
                </Field>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PRESET_KG.map((preset) => (
                <Choice
                  key={preset}
                  pressed={parsedQty === preset}
                  onClick={() => setQtyText(String(preset))}
                  className="min-h-9 px-2.5 text-[0.75rem]"
                >
                  {preset} kg
                </Choice>
              ))}
            </div>
          </div>

          {/* ── the selling price ───────────────────────────────────────────── */}
          <div role="group" aria-labelledby="price-heading" className="flex flex-col gap-3 border-t border-rule pt-5">
            <h2 id="price-heading" className="eyebrow border-b border-rule pb-2 text-ink-2">
              Your selling price
            </h2>
            <p className="max-w-[46ch] text-[0.8125rem] leading-relaxed text-ink-2">
              What you charge for one kilogram. Every option is valued from this figure, so
              it changes what the app recommends.
            </p>

            <Field
              label="Price per kg"
              htmlFor="scan-price"
              suffix={<Unit>RWF</Unit>}
              error={priceError ?? undefined}
              hint={
                parsedPrice !== null
                  ? `Example: ${parsedPrice.toLocaleString("en-GB")} × ${(parsedQty ?? 0).toLocaleString("en-GB")} kg = ${(parsedPrice * (parsedQty ?? 0)).toLocaleString("en-GB")} RWF if it all sells.`
                  : profile.data?.default_sale_price_rwf_per_kg
                    ? `Leave empty to use your saved price: ${profile.data.default_sale_price_rwf_per_kg.toLocaleString("en-GB")} RWF/kg.`
                    : "Leave empty to use the example price, which is not your own figure."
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

          <Toggle
            checked={mold}
            onChange={setMold}
            label="Any visible mold?"
            hint="Mold changes which buyers will take the batch."
          />

          {error ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-xs border border-brick/40 bg-brick-tint px-3 py-2 text-[0.8125rem] leading-snug font-medium text-brick-ink"
            >
              <Icon name="alert" size={15} className="mt-[2px] shrink-0" />
              {error}
            </p>
          ) : null}

          {/* ── the action ──────────────────────────────────────────────────── */}
          <div className="flex flex-col gap-2 border-t-2 border-brand pt-4">
            <div className="flex items-baseline justify-between gap-3">
              <FieldLabel>This batch</FieldLabel>
              <span className="flex items-baseline gap-2">
                <Figure size="md" tone="ink">
                  {parsedQty === null ? "—" : parsedQty.toLocaleString("en-GB", { maximumFractionDigits: 1 })}
                </Figure>
                <Unit>kg</Unit>
                <Icon name="chevron-right" size={14} className="text-ink-3" />
                {confirmed ? (
                  <ConditionStamp stage={confirmed} size="sm" />
                ) : (
                  <span className="text-[0.75rem] font-medium text-ink-3">no condition yet</span>
                )}
              </span>
            </div>

            <Button
              variant="primary"
              size="lg"
              full
              disabled={!confirmed || parsedQty === null || priceError !== null}
              loading={addToStock.isPending}
              onClick={() => addToStock.mutate()}
              iconAfter="arrow-right"
            >
              {addToStock.isPending ? "Adding to stock…" : "Confirm and add to stock"}
            </Button>

            <p className="flex items-start gap-1.5 text-[0.75rem] leading-relaxed text-ink-3">
              <Icon name="info" size={13} className="mt-[2px] shrink-0" />
              <span>The photo check is a visual estimate, not a food-safety assessment.</span>
            </p>

            <HowWellItWorks />
          </div>
        </div>
      </div>

      {/*
        The empty-batch hint sits below the fold on purpose: the primary path is the
        photo. It names the alternative without competing with it.
      */}
      {phase === "empty" && !confirmed ? (
        <Notice tone="neutral" icon="info">
          No photo? You can still enter a batch by hand: choose the condition and the
          weight above, then confirm. Nothing is sent until you do.
        </Notice>
      ) : null}

      {file ? <span className="sr-only">Selected photo: {file.name}</span> : null}
    </section>
  );
}

/**
 * What the photo check can do, measured.
 *
 * A vendor is being asked to trust a number, so the number it gets right belongs
 * one tap away rather than in a README. The figures are read from
 * `GET /scan/model`, which in turn reads `ml/artifacts/eval.json`: nothing on this
 * screen is typed by hand. If the card cannot load, the disclosure says only what
 * is always true and never invents a percentage.
 *
 * It is a `<details>`, closed by default: the vendor's next step is the condition,
 * and this is the footnote a sceptical reader can open.
 */
function HowWellItWorks() {
  const card = useQuery({
    queryKey: ["model", "card"],
    queryFn: () => apiGet<ModelCard>("/scan/model"),
    retry: 0,
    staleTime: Infinity,
  });

  return (
    <details className="group border-t border-rule pt-2.5">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-1.5 text-[0.75rem] font-medium text-ink-2 transition-colors hover:text-ink">
        <Icon
          name="chevron-right"
          size={12}
          className="transition-transform group-open:rotate-90"
        />
        How well does the photo check work?
      </summary>

      {card.isSuccess ? (
        <div className="mt-2 flex flex-col gap-2 text-[0.75rem] leading-relaxed text-ink-2">
          <p>
            On {card.data.test_images} photographs it had never seen, it read the condition
            correctly {Math.round(card.data.accuracy * 100)}% of the time. A batch can read
            as one stage when it is another, so you confirm every batch yourself.
          </p>
          <p>
            It was least reliable on partly spoiled produce: it recognised{" "}
            {Math.round(card.data.per_class.deteriorating.recall * 100)}% of
            deteriorating batches and {Math.round(card.data.per_class.severe.recall * 100)}% of
            severely deteriorated ones.
          </p>
          <p className="text-ink-3">
            The photo check cannot tell you whether produce is safe to eat, or how many days
            it will keep. Those are questions for your own eyes and your buyers.
          </p>
        </div>
      ) : (
        <p className="mt-2 text-[0.75rem] leading-relaxed text-ink-3">
          The photo check is an estimate made from a single picture. It can read a batch as
          one condition when it is another, and on some photographs it cannot judge at all.
          That is why you confirm every batch yourself.
        </p>
      )}
    </details>
  );
}

/**
 * The confidence meter.
 *
 * A ruler rather than a progress bar: ticks at every 20%, a filled span, and the
 * number printed at the end. The percentage is the signal; the bar is the reading
 * aid, so a vendor who cannot judge a bar still has the figure and the word.
 */
function ConfidenceMeter({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[0.75rem] font-medium text-ink-3">How sure the AI is</span>
        <span className="figure tablet text-[0.9375rem] text-ink">{pct}%</span>
      </div>
      <div
        className="relative h-2 w-full overflow-hidden rounded-xs bg-rule/60"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="How sure the AI is"
      >
        <div className="h-full rounded-xs bg-brand" style={{ width: `${pct}%` }} />
      </div>
      <div aria-hidden="true" className="flex justify-between px-px">
        {[0, 20, 40, 60, 80, 100].map((tick) => (
          <span key={tick} className="h-1 w-px bg-rule-strong/70" />
        ))}
      </div>
    </div>
  );
}
