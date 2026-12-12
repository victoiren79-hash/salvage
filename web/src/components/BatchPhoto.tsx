/**
 * The stored photo of one batch.
 *
 * The batch list says `has_photo`; the bytes come from a vendor-scoped endpoint that
 * needs the bearer token, so this fetches and wraps them rather than pointing an
 * `<img>` at the API. The object URL is revoked when the batch card goes away, so a
 * long session does not accumulate blobs.
 *
 * When there is no photo, nothing is rendered: an empty frame would suggest the app
 * lost one.
 */

import { useEffect, useState } from "react";
import { fetchPhotoUrl } from "../api/client";

export function BatchPhoto({ batchId, alt }: { batchId: string; alt: string }) {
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
    // The record is intact; only the picture is unreadable. Say so quietly.
    return <p className="text-xs text-ink-muted">The photo for this batch could not be loaded.</p>;
  }
  if (!url) {
    return <div aria-hidden="true" className="h-16 w-16 shrink-0 animate-pulse rounded-control bg-line" />;
  }
  return (
    <img
      src={url}
      alt={alt}
      className="h-16 w-16 shrink-0 rounded-control object-cover"
      loading="lazy"
    />
  );
}
