/**
 * The stored photo of one batch.
 *
 * The batch list says `has_photo`; the bytes come from a vendor-scoped endpoint that
 * needs the bearer token, so this fetches and wraps them rather than pointing an
 * `<img>` at the API. The object URL is revoked when the component goes away, so a
 * long session does not accumulate blobs.
 *
 * **Why the photo is now visible at every width.** It used to be rendered `hidden
 * md:block` in the stock list, so on the phone -- the device the vendor actually
 * carries to the market -- a batch's photograph never appeared at all, even though the
 * bytes had been stored correctly. A vendor who photographed a crate, added it to
 * stock, and saw no picture had every reason to think the photo was lost. It is the
 * recognition aid for "which crate is this", and the phone is where that question is
 * asked.
 *
 * Sizes, because each place asks a different question:
 *
 * - `thumb` in dense rows: small, square, "which crate is this".
 * - `card` in the stock list: a recognisable square.
 * - `preview` on older layouts: a larger square.
 * - `hero` on the batch page: the crate across the top of the screen.
 *
 * With no photo it renders nothing at all: an empty frame would suggest the app
 * lost one.
 */

import { useEffect, useState } from "react";
import { fetchPhotoUrl } from "../api/client";

type Size = "thumb" | "preview" | "card" | "hero";

const SIZE_CLASS: Record<Size, string> = {
  thumb: "h-12 w-12 sm:h-16 sm:w-16",
  card: "h-16 w-16 sm:h-20 sm:w-20",
  preview: "h-24 w-24 sm:h-32 sm:w-32",
  // The batch page shows the crate across the top of its header card. No border
  // or radius, because the card supplies both.
  hero: "h-52 w-full rounded-none border-0 object-cover sm:h-64",
};

export function BatchPhoto({
  batchId,
  alt,
  size = "thumb",
  className = "",
}: {
  batchId: string;
  alt: string;
  size?: Size;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let created: string | null = null;
    setUrl(null);
    setFailed(false);
    fetchPhotoUrl(`/batches/${batchId}/photo`)
      .then((objectUrl) => {
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        created = objectUrl;
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [batchId]);

  if (failed) {
    // The record is intact; only the picture is unreadable. Say so quietly, in words
    // rather than an empty frame -- an empty frame suggests the batch is gone.
    return (
      <span className="text-[0.6875rem] leading-snug text-ink-3">
        The photo for this batch could not be loaded.
      </span>
    );
  }
  if (!url) {
    return (
      <span
        aria-hidden="true"
        className={`${SIZE_CLASS[size]} shrink-0 animate-pulse rounded-[12px] bg-sunk ${className}`}
      />
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      className={`${SIZE_CLASS[size]} shrink-0 rounded-[12px] object-cover ${className}`}
    />
  );
}
