/**
 * Scan: photo -> estimate -> the vendor's confirmation -> the move.
 *
 * A confident photo check pre-selects its condition, so the vendor confirms the
 * reading with one tap rather than entering it again. Nothing enters the stall
 * until they add it, and they can change the condition first. Weight and price
 * belong to the crate, so they sit inline on this screen.
 */

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { apiGet, apiPostPhoto, apiPost, ApiError, asDataUrl, compressPhoto } from "../../api/client";
import type { Batch, ScanResult, Stage, VendorProfile } from "../../api/types";
import { PRODUCE_LABEL, STAGE_LABEL } from "../../lib/format";
import { Icon } from "../../design/Icon";
import { Button } from "../../design/Button";
import { Field, Input, Toggle } from "../../design/Field";
import { ConditionStamp } from "../../design/ConditionStamp";
import { Tag } from "../../design/Feedback";
import { useCurrency, useMoney } from "../../lib/currency";
import { bestStage } from "../../lib/stage";

const STAGES: Stage[] = ["fresh", "deteriorating", "severe"];

const MIN_QTY_KG = 0.5;
const MAX_QTY_KG = 10_000;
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

function readPrice(text: string, max = MAX_PRICE): { value: number | null; error: string | null } {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return { value: null, error: null };
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { value: null, error: "Enter the price as a number." };
  if (value <= 0) return { value: null, error: "The price must be more than 0." };
  if (value > max) return { value: null, error: "That price is too high." };
  return { value, error: null };
}

function checkFailure(err: unknown): string {
  if (err instanceof ApiError && err.code === "model_unavailable") return "The photo check is not available right now.";
  if (err instanceof ApiError && err.code === "photo_unreadable") return "That photo could not be read.";
  return "The photo check did not answer.";
}

const STAGE_HINT: Record<Stage, { icon: "leaf" | "warning" | "alert"; text: string; tone: string }> = {
  fresh: { icon: "leaf", text: "Firm, even colour", tone: "leaf" },
  deteriorating: { icon: "warning", text: "Soft spots, wrinkles", tone: "amber" },
  severe: { icon: "alert", text: "Spoiled, not sellable", tone: "brick" },
};

const SAMPLES: { stage: Stage; file: string; label: string; produce: string }[] = [
  { stage: "fresh", file: "/sample/fresh.jpg", label: "Fresh", produce: "Tomato" },
  { stage: "deteriorating", file: "/sample/deteriorating.jpg", label: "Deteriorating", produce: "Banana" },
  { stage: "severe", file: "/sample/severe.jpg", label: "Severely deteriorated", produce: "Tomato" },
];

const STAGE_ICON: Record<Stage, string> = {
  fresh: "bg-leaf/12 text-leaf-ink",
  deteriorating: "bg-amber/14 text-amber-ink",
  severe: "bg-brick/14 text-brick-ink",
};

type Phase = "empty" | "photo" | "analyzing" | "result";

export function ScanPage() {
  const money = useMoney();
  const { currency, rate } = useCurrency();
  const usd = currency === "USD" && rate !== null;
  const priceCurrency = usd ? "USD" : "RWF";
  const priceMax = usd && rate ? Math.floor(MAX_PRICE / rate.rwf_per_usd) : MAX_PRICE;
  const [phase, setPhase] = useState<Phase>("empty");
  const [preview, setPreview] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [photoLabel, setPhotoLabel] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<ScanResult | null>(null);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<Stage | null>(null);
  const [qtyText, setQtyText] = useState("20");
  const { value: parsedQty, error: qtyError } = readQuantity(qtyText);
  const [priceText, setPriceText] = useState("");
  const { value: parsedPrice, error: priceError } = readPrice(priceText, priceMax);
  const parsedPriceRwf =
    parsedPrice === null ? null : usd && rate ? parsedPrice * rate.rwf_per_usd : parsedPrice;
  const [mold, setMold] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sampleLoading, setSampleLoading] = useState<Stage | null>(null);
  const profile = useQuery({
    queryKey: ["vendor", "profile"],
    queryFn: () => apiGet<VendorProfile>("/vendors/me"),
    staleTime: 60_000,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const lastPriceCurrency = useRef(priceCurrency);

  // The number in the price field is in the displayed currency. Convert it in
  // place when the top-bar switch changes, so the vendor's amount is preserved.
  useEffect(() => {
    if (lastPriceCurrency.current === priceCurrency) return;
    lastPriceCurrency.current = priceCurrency;
    const raw = priceText.trim().replace(",", ".");
    if (raw === "" || !rate) return;
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount <= 0) return;
    if (priceCurrency === "USD") {
      setPriceText((amount / rate.rwf_per_usd).toFixed(2));
    } else {
      setPriceText(String(Math.round(amount * rate.rwf_per_usd)));
    }
  }, [priceCurrency, rate, priceText]);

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
      // SALVAGE does the classification. Even when the confidence gate
      // abstains, the probabilities still have a closest match, so the vendor
      // is never asked to pick a condition by hand.
      setConfirmed(data.top_stage ?? bestStage(data.stage_probs));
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
            produce: estimate.produce ?? undefined,
            photo_thumb: file ? await asDataUrl(file) : undefined,
          }
        : { stage_override: confirmed };
      return apiPost<Batch>("/batches", {
        ...condition,
        qty_kg: parsedQty,
        ...(parsedPriceRwf !== null ? { sale_price_rwf_per_kg: parsedPriceRwf } : {}),
        mold_flag: mold,
      });
    },
    onSuccess: async (batch) => {
      await queryClient.invalidateQueries({ queryKey: ["batches"] });
      navigate(`/batch/${batch.batch_id}`);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "batch_unconfirmed") {
        setError("Confirm the condition first: choose what the produce is like.");
      } else if (err instanceof ApiError && err.code === "photo_too_large") {
        setError("That photo is too large to keep. Try again in better light, or add the batch without it.");
      } else if (err instanceof ApiError && err.code === "photo_unreadable") {
        setError("That photo couldn't be stored. Try a different one, or add the batch without it.");
      } else {
        setError("Couldn't add this batch. Check the quantity and try again.");
      }
    },
  });

  function pick(chosen: File | null, caption?: string) {
    if (!chosen) return;
    setFile(chosen);
    setPhotoLabel(caption ?? chosen.name);
    setPreview(URL.createObjectURL(chosen));
    setPhase("photo");
    scan.mutate(chosen);
  }

  /** Samples run the real pipeline: fetch an image, wrap it as a File, and scan it. */
  async function pickSample(sample: (typeof SAMPLES)[number]) {
    if (sampleLoading || analyzing) return;
    setSampleLoading(sample.stage);
    try {
      const response = await fetch(sample.file);
      if (!response.ok) throw new Error("missing sample");
      const blob = await response.blob();
      pick(
        new File([blob], `sample-${sample.stage}.jpg`, { type: blob.type || "image/jpeg" }),
        `Sample · ${sample.label}`,
      );
    } catch {
      setEstimate(null);
      setConfirmed(null);
      setFile(null);
      setPreview(null);
      setPhotoLabel(null);
      setCheckNote("That sample could not be loaded. Upload your own photo instead.");
      setPhase("result");
    } finally {
      setSampleLoading(null);
    }
  }

  const analyzing = phase === "analyzing";
  const showResult = phase === "result" || analyzing;

  function confirmationStatus(): string | null {
    if (!confirmed) return null;
    if (!estimate) return `Entered by hand: ${STAGE_LABEL[confirmed]}. No photo check was used.`;
    const best = estimate.top_stage ?? bestStage(estimate.stage_probs);
    if (estimate.top_stage === null) {
      if (confirmed === best) {
        return `The photo check's best guess is ${STAGE_LABEL[confirmed]}. Change it if you see otherwise.`;
      }
      return `You changed it to ${STAGE_LABEL[confirmed]}. The photo check's best guess was ${STAGE_LABEL[best]}.`;
    }
    if (confirmed === best) {
      return `The photo check selected ${STAGE_LABEL[confirmed]}. Change it if you see otherwise.`;
    }
    return `You changed it to ${STAGE_LABEL[confirmed]}. The photo check estimated ${STAGE_LABEL[best]}.`;
  }
  const suggestedStage = estimate ? (estimate.top_stage ?? bestStage(estimate.stage_probs)) : null;
  const autoSelected = estimate !== null && confirmed === suggestedStage;
  const status = confirmationStatus();
  const canAdd = confirmed !== null && parsedQty !== null && priceError === null;
  const ctaLabel = addToStock.isPending
    ? "Opening the move…"
    : parsedQty !== null
      ? `See the best move for ${parsedQty.toLocaleString("en-GB")} kg`
      : "See the best move";
  const savedPrice = profile.data?.default_sale_price_rwf_per_kg;
  const examplePrice = profile.data?.example_sale_price_rwf_per_kg;
  const displayPriceValue = (amount: number) =>
    usd && rate ? (amount / rate.rwf_per_usd).toFixed(2) : String(Math.round(amount));
  const allSells = parsedPriceRwf !== null && parsedQty !== null ? parsedPriceRwf * parsedQty : null;

  return (
    <section aria-labelledby="scan-heading" className="mx-auto flex w-full max-w-[66rem] flex-col gap-7">
      <header className="flex flex-col gap-2.5">
        <p className="eyebrow flex items-center gap-2.5 text-brand">
          <span aria-hidden="true" className="h-px w-6 bg-[linear-gradient(90deg,#F0B45C,transparent)]" />
          New scan
        </p>
        <h1 id="scan-heading" className="max-w-[18ch] font-display text-[2.35rem] leading-[1.04] font-medium text-ink sm:text-[3.1rem]">
          Scan produce before it <em className="text-brand not-italic">loses value</em>
        </h1>
        <p className="max-w-[48ch] text-[0.9375rem] leading-relaxed text-ink-2">
          One photo. The check reads the condition. We price every way to move it.
        </p>
      </header>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        aria-label="Photo of the produce batch"
        onChange={(event) => pick(event.target.files?.[0] ?? null)}
      />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)] lg:gap-6">
        {/* ── the scan ─────────────────────────────────────────────────────── */}
        <div className="card relative overflow-hidden p-5 sm:p-7">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-[radial-gradient(circle,rgba(240,180,92,0.18),transparent_66%)]"
          />
          <div className="relative">
            <h2 className="font-display text-[1.45rem] leading-tight font-medium text-ink">The photo</h2>
            <p className="mt-1 text-[0.8125rem] leading-relaxed text-ink-3">
              One crate per photo. Daylight works best.
            </p>

            {preview ? (
              <div className="relative mt-5 overflow-hidden rounded-[20px] border border-white/10">
                <img src={preview} alt="The batch you photographed" className="h-[15rem] w-full object-cover sm:h-[18rem]" />
                <span className="absolute bottom-3 left-3 max-w-[70%] truncate rounded-full border border-white/10 bg-black/55 px-3 py-1.5 text-[0.75rem] font-semibold text-ink backdrop-blur-md">
                  {photoLabel ?? file?.name ?? "Photo ready"}
                </span>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="absolute right-3 top-3 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3.5 text-[0.75rem] font-semibold text-ink backdrop-blur-md transition-colors hover:bg-black/70"
                >
                  <Icon name="camera" size={15} strokeWidth={2} />
                  Replace
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="mt-5 flex min-h-[15rem] w-full flex-col items-center justify-center gap-3.5 rounded-[20px] border-[1.5px] border-dashed border-white/20 bg-white/[0.02] px-6 py-10 text-center transition-all hover:border-brand/50 hover:bg-brand/[0.045] sm:min-h-[18rem]"
              >
                <span className="flex h-16 w-16 items-center justify-center rounded-[20px] border border-brand/25 bg-[linear-gradient(150deg,rgba(240,180,92,0.2),rgba(240,180,92,0.05))] text-brand shadow-[0_0_36px_-10px_rgba(240,180,92,0.5)]">
                  <Icon name="camera" size={28} strokeWidth={1.8} />
                </span>
                <span>
                  <span className="block text-[1rem] font-semibold text-ink">Add a photo</span>
                  <span className="mt-1 block text-[0.8125rem] text-ink-3">or drop it here · JPG or PNG</span>
                </span>
              </button>
            )}

            <div className="mt-5 flex flex-wrap gap-2.5">
              <Button
                variant={preview ? "secondary" : "primary"}
                size="lg"
                icon="camera"
                onClick={() => inputRef.current?.click()}
                className={preview ? "flex-1" : "w-full"}
              >
                {preview ? "Retake" : "Take a photo"}
              </Button>
              {preview ? (
                <Button variant="quiet" size="lg" onClick={() => inputRef.current?.click()}>
                  Choose another
                </Button>
              ) : null}
            </div>

            {analyzing ? (
              <div role="status" className="mt-4 flex items-center gap-3 rounded-[16px] border border-brand/20 bg-brand/[0.07] px-4 py-3">
                <span className="h-5 w-5 animate-[salvage-spin_1.1s_linear_infinite] rounded-full border-2 border-brand/25 border-t-brand" />
                <div>
                  <p className="text-[0.8125rem] font-semibold text-ink">Reading the photo</p>
                  <p className="text-[0.75rem] text-ink-3">Colour, texture and surface cues.</p>
                </div>
              </div>
            ) : null}

            <div className="mt-6 border-t border-white/[0.07] pt-4">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-[0.8125rem] font-semibold text-ink">Or try a sample</h3>
                <span className="text-[0.6875rem] text-ink-3">Runs the real check</span>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {SAMPLES.map((sample) => (
                  <button
                    key={sample.stage}
                    type="button"
                    disabled={sampleLoading !== null || analyzing}
                    onClick={() => void pickSample(sample)}
                    aria-label={`Try a ${sample.label.toLowerCase()} sample`}
                    className="group relative min-h-[6.5rem] overflow-hidden rounded-[15px] border border-white/10 bg-white/[0.03] text-left transition-all hover:border-brand/40 hover:bg-brand/[0.05] disabled:opacity-60"
                  >
                    <img
                      src={sample.file}
                      alt=""
                      loading="lazy"
                      className="h-[5rem] w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                    />
                    <span className="block px-2 py-1.5">
                      <span className="block text-[0.6875rem] font-semibold leading-tight text-ink-2">
                        {sampleLoading === sample.stage ? "Loading…" : sample.label}
                      </span>
                      <span className="mt-0.5 block text-[0.625rem] leading-tight text-ink-3">
                        {sample.produce}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[0.6875rem] leading-relaxed text-ink-3">
                Sample photos run through the same model as your own. You can still upload any photo above.
              </p>
            </div>
          </div>
        </div>

        {/* ── the reading and the decision ─────────────────────────────────── */}
        <div className="flex flex-col gap-5">
          {showResult ? (
            <div aria-label="Photo check result" className="card p-5">
              {analyzing ? (
                <div className="flex items-center gap-4 py-1">
                  <span className="h-10 w-10 animate-[salvage-spin_1.1s_linear_infinite] rounded-full border-2 border-brand/25 border-t-brand" />
                  <div>
                    <p className="font-display text-[1.15rem] text-ink">Checking your produce</p>
                    <p className="mt-0.5 text-[0.8125rem] text-ink-3">This takes a moment.</p>
                  </div>
                </div>
              ) : estimate && suggestedStage ? (
                <div className="flex items-center gap-4">
                  <ConfidenceRing value={estimate.confidence} stage={suggestedStage} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <ConditionStamp stage={suggestedStage} />
                      <Tag>{Math.round(estimate.confidence * 100)}% sure</Tag>
                      {estimate.top_stage === null ? <Tag>Best guess</Tag> : null}
                      {estimate.produce ? <Tag>{PRODUCE_LABEL[estimate.produce]}</Tag> : null}
                    </div>
                    <p className="mt-2 line-clamp-3 text-[0.8125rem] leading-relaxed text-ink-2">
                      {estimate.top_stage === null
                        ? "Closest match, selected below."
                        : estimate.note}
                    </p>
                    <p className="mt-1.5 text-[0.75rem] text-ink-3">Add the crate to use this condition.</p>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-3" role="alert">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brick/12 text-brick-ink">
                    <Icon name="alert" size={17} strokeWidth={2} />
                  </span>
                  <div>
                    <p className="text-[0.875rem] font-semibold text-ink">{checkNote}</p>
                    <p className="mt-0.5 text-[0.8125rem] text-ink-2">You can still enter the condition by hand.</p>
                  </div>
                </div>
              )}

            </div>
          ) : null}

          <section aria-labelledby="condition-heading" role="group" className="card p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="eyebrow text-brand">{estimate ? "Confirmation" : "Condition"}</p>
                <h2 id="condition-heading" className="mt-1.5 font-display text-[1.5rem] leading-none text-ink">
                  {estimate ? "Looks right?" : "What do you see?"}
                </h2>
              </div>
              {confirmed ? <ConditionStamp stage={confirmed} size="sm" /> : null}
            </div>

            <div className="mt-4 flex flex-col gap-2">
              {STAGES.map((stage) => {
                const active = confirmed === stage;
                const hint = STAGE_HINT[stage];
                return (
                  <button
                    key={stage}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setConfirmed(stage)}
                    className={`flex min-h-[4rem] w-full items-center gap-3 rounded-[17px] border px-3.5 py-3 text-left transition-all duration-200 ${
                      active
                        ? "border-brand/35 bg-brand/[0.09] shadow-[0_0_24px_-10px_rgba(240,180,92,0.5)]"
                        : "border-white/[0.07] bg-white/[0.025] hover:border-white/15 hover:bg-white/[0.045]"
                    }`}
                  >
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] ${STAGE_ICON[stage]}`}>
                      <Icon name={hint.icon} size={19} strokeWidth={2} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[0.9375rem] font-semibold text-ink">{STAGE_LABEL[stage]}</span>
                      <span className="mt-0.5 block text-[0.75rem] text-ink-3">{hint.text}</span>
                    </span>
                    <span
                      aria-hidden="true"
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        active ? "border-brand bg-brand text-on-brand" : "border-white/20"
                      }`}
                    >
                      {active ? <Icon name="check" size={14} strokeWidth={2.8} /> : null}
                    </span>
                  </button>
                );
              })}
            </div>

            {status ? (
              <p role="status" className="mt-3 flex items-start gap-2 rounded-[14px] bg-brand/[0.07] px-3 py-2.5 text-[0.75rem] leading-snug text-ink-2">
                <Icon
                  name={autoSelected ? "info" : "check"}
                  size={14}
                  strokeWidth={2.2}
                  className="mt-[2px] shrink-0 text-brand"
                />
                <span>{status}</span>
              </p>
            ) : null}
          </section>

          <section aria-labelledby="crate-heading" className="card p-5">
            <p className="eyebrow text-brand">The crate</p>
            <h2 id="crate-heading" className="mt-1.5 font-display text-[1.5rem] leading-none text-ink">
              Weight and price
            </h2>

            <div className="mt-4 grid gap-x-4 gap-y-3 sm:grid-cols-2">
              <Field
                label="Weight"
                htmlFor="scan-qty"
                suffix={<span className="text-[0.75rem] font-medium text-ink-3">kg</span>}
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
                  className="figure text-[1.5rem]"
                />
              </Field>

              <Field
                label="Price / kg"
                htmlFor="scan-price"
                suffix={<span className="text-[0.75rem] font-medium text-ink-3">{priceCurrency}</span>}
                error={priceError ?? undefined}
                hint={
                  parsedPriceRwf !== null
                    ? `If all sells: ${money(parsedPriceRwf * (parsedQty ?? 0))}`
                    : savedPrice
                      ? `Saved: ${money(savedPrice)}/kg`
                      : "Optional"
                }
              >
                <Input
                  id="scan-price"
                  type="number"
                  inputMode="decimal"
                  min={usd ? 0.01 : 1}
                  max={priceMax}
                  step={usd ? "0.01" : "1"}
                  value={priceText}
                  onChange={(event) => setPriceText(event.target.value)}
                  placeholder={
                    savedPrice ? displayPriceValue(savedPrice) : examplePrice ? displayPriceValue(examplePrice) : ""
                  }
                  aria-label="Selling price per kilogram"
                  invalid={priceError !== null}
                  className="figure text-[1.5rem]"
                />
              </Field>
            </div>

            <div className="mt-3 rounded-[15px] border border-white/[0.07] bg-white/[0.025] px-4 py-3">
              <Toggle checked={mold} onChange={setMold} label="Visible mold" hint="Changes which buyers will take it." />
            </div>

            {allSells !== null ? (
              <div className="mt-3 flex items-baseline justify-between gap-3 px-1">
                <span className="text-[0.8125rem] text-ink-3">If the whole crate sells</span>
                <span className="figure tabular text-[1.4rem] leading-none text-brand">{money(allSells)}</span>
              </div>
            ) : (
              <p className="mt-3 px-1 text-[0.75rem] leading-relaxed text-ink-3">
                No price entered: the engine uses{" "}
                {examplePrice ? `${money(examplePrice)}/kg` : "its example price"}.
              </p>
            )}
          </section>

          {error ? (
            <p role="alert" className="flex items-start gap-2 rounded-[16px] border border-brick/25 bg-brick/10 px-4 py-3 text-[0.8125rem] font-medium text-brick-ink">
              <Icon name="alert" size={15} className="mt-[2px] shrink-0" />
              {error}
            </p>
          ) : null}

          <div>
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
            <p className="mt-2 text-center text-[0.75rem] text-ink-3">
              {confirmed ? "Uses this condition and opens its move." : "Choose what you see first."}
            </p>
          </div>

          <p className="text-center text-[0.75rem] leading-relaxed text-ink-3">
            The photo check is a visual estimate, not a food-safety assessment.{" "}
            <Link
              to="/method"
              className="inline-block py-[15px] -my-[15px] font-semibold text-brand underline decoration-brand/30 underline-offset-4"
            >
              How this works
            </Link>
          </p>
        </div>
      </div>

      {file ? <span className="sr-only">Selected photo: {file.name}</span> : null}
    </section>
  );
}

/** A soft confidence ring. The number is the signal; the ring is the aid. */
function ConfidenceRing({ value, stage }: { value: number; stage: Stage }) {
  const pct = Math.round(value * 100);
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - pct / 100);
  const tone =
    stage === "fresh" ? "text-leaf" : stage === "deteriorating" ? "text-amber" : "text-brick";
  return (
    <div
      className="relative h-[5.4rem] w-[5.4rem] shrink-0"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="How sure the AI is"
    >
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={radius} fill="none" stroke="rgba(255,244,225,0.08)" strokeWidth="8" />
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className={tone}
          style={{ filter: "drop-shadow(0 0 6px currentColor)" }}
        />
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`figure tabular text-[1.45rem] leading-none ${tone}`}>{pct}%</span>
        <span className="mt-1 text-[0.5625rem] font-semibold uppercase tracking-[0.14em] text-ink-3">sure</span>
      </span>
    </div>
  );
}
