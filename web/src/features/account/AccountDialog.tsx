/**
 * The account sheet: the vendor's own settings.
 *
 * Two things live here, and both are properties of the stall rather than of a
 * batch: the price charged per kilogram, and the currency every figure is shown in.
 * The app had no surface for either -- the price was retyped per crate and the
 * currency could not be chosen at all.
 *
 * **The currency is a display preference, and the sheet says so.** Choosing USD does
 * not convert the vendor's records; it changes how they are displayed, from one
 * dated rate the sheet shows with its publication date. A vendor who believes their
 * data changed currency would be badly misled, so the policy sentence is not in a
 * footnote -- it is the paragraph under the control.
 */

import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiPatch } from "../../api/client";
import type { Currency, CurrencySettings, VendorProfile } from "../../api/types";
import { Button } from "../../design/Button";
import { Dialog } from "../../design/Dialog";
import { Choice, Field, Input } from "../../design/Field";
import { Icon } from "../../design/Icon";
import { Note } from "../../design/Type";

const CURRENCY_NAME: Record<Currency, string> = {
  RWF: "Rwandan franc",
  USD: "US dollar",
};

export function AccountDialog({
  open,
  onClose,
  profile,
  settings,
}: {
  open: boolean;
  onClose: () => void;
  profile: VendorProfile | undefined;
  settings: CurrencySettings | undefined;
}) {
  const [currency, setCurrency] = useState<Currency | null>(null);
  const [priceText, setPriceText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  // Seed the form from the server each time it opens, so a stale local edit is not
  // carried forward as if it had been saved.
  useEffect(() => {
    if (!open) return;
    setCurrency(profile?.currency ?? settings?.currency ?? "RWF");
    setPriceText(
      profile?.default_sale_price_rwf_per_kg != null ? String(profile.default_sale_price_rwf_per_kg) : "",
    );
    setError(null);
  }, [open, profile, settings]);

  const save = useMutation({
    mutationFn: async (fields: { currency?: Currency; default_sale_price_rwf_per_kg?: number | null }) =>
      apiPatch<VendorProfile>("/vendors/me", fields),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["vendor", "profile"] }),
        queryClient.invalidateQueries({ queryKey: ["currency"] }),
        // The stock list and recommendations carry money; they must convert too.
        queryClient.invalidateQueries({ queryKey: ["batches"] }),
      ]);
      onClose();
    },
    onError: (err) => {
      setError(err instanceof ApiError ? err.message : "Could not save. Check your connection and try again.");
    },
  });

  function submit() {
    if (!currency) return;
    const trimmed = priceText.trim().replace(",", ".");
    const price = trimmed === "" ? null : Number(trimmed);
    if (price !== null && (!Number.isFinite(price) || price <= 0)) {
      setError("The price must be a number above 0, or left empty.");
      return;
    }
    save.mutate({
      currency,
      ...(price !== null ? { default_sale_price_rwf_per_kg: price } : {}),
    });
  }

  const rate = settings?.rate;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Your stall settings"
      ariaLabel="Stall settings"
      dismissible={!save.isPending}
      description="Applies to every screen. Existing records keep the values they were saved with."
      footer={
        <div className="flex flex-col gap-2 pb-1">
          {error ? (
            <p role="alert" className="text-[0.8125rem] font-medium text-brick-ink">
              {error}
            </p>
          ) : null}
          <Button variant="primary" size="lg" full loading={save.isPending} onClick={submit}>
            {save.isPending ? "Saving…" : "Save settings"}
          </Button>
          <Button variant="quiet" size="md" full disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5 pb-1">
        <div role="group" aria-labelledby="account-currency" className="flex flex-col gap-2">
          <span id="account-currency" className="eyebrow text-ink-3">
            Currency
          </span>
          <div className="flex flex-wrap gap-1.5">
            {(["RWF", "USD"] as Currency[]).map((code) => (
              <Choice
                key={code}
                pressed={currency === code}
                onClick={() => {
                  setCurrency(code);
                  setError(null);
                }}
              >
                {code}
                <span className="ml-1 text-[0.6875rem] font-normal opacity-80">{CURRENCY_NAME[code]}</span>
              </Choice>
            ))}
          </div>
          <p className="text-[0.75rem] leading-relaxed text-ink-3">
            {currency === "USD" && rate
              ? `Amounts are shown in dollars at ${rate.rwf_per_usd.toLocaleString("en-GB", {
                  maximumFractionDigits: 2,
                })} RWF per US$, published ${formatDate(rate.retrieved_at)}${
                  rate.provider ? ` by ${rate.provider}` : ""
                }. Your records stay in Rwandan francs.`
              : "Amounts are shown in Rwandan francs, the currency every calculation uses."}
          </p>
        </div>

        <Field
          label="Your usual price per kg"
          htmlFor="account-price"
          hint={
            profile?.example_sale_price_rwf_per_kg != null
              ? `Used for new batches when you do not enter one. The example price is ${profile.example_sale_price_rwf_per_kg.toLocaleString("en-GB")} RWF/kg.`
              : "Used for new batches when you do not enter one."
          }
          error={
            priceText.trim() !== "" && (!Number.isFinite(Number(priceText.replace(",", "."))) || Number(priceText.replace(",", ".")) <= 0)
              ? "Enter a price above 0, or leave it empty."
              : undefined
          }
        >
          <Input
            id="account-price"
            type="number"
            inputMode="decimal"
            min={1}
            step="1"
            value={priceText}
            onChange={(event) => setPriceText(event.target.value)}
            placeholder="e.g. 1000"
            aria-label="Usual price per kilogram"
            className="figure"
          />
        </Field>

        <Note tone="neutral">
          <span className="flex items-start gap-1.5 not-italic">
            <Icon name="info" size={14} className="mt-[3px] shrink-0" />
            <span>
              Changing the currency changes how amounts are displayed. It does not change what
              is stored, and it never rewrites a recorded action: each one keeps the exchange
              rate it was saved with.
            </span>
          </span>
        </Note>
      </div>
    </Dialog>
  );
}

/** "14 Dec 2026" from an ISO timestamp, or the raw value when it cannot be parsed. */
function formatDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
