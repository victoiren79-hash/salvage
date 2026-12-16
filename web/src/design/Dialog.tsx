/**
 * One dialog, used by every confirmation and sheet in the product.
 *
 * The four hand-written `fixed inset-0` blocks this replaces shared a real defect:
 * no focus trap, no Escape handling, no scroll lock, and no return of focus to the
 * control that opened them. A keyboard user could tab out of an open dialog onto
 * the page behind it, and a screen reader was never told the dialog had opened.
 *
 * What this does:
 *  · `role="dialog"` + `aria-modal` + `aria-labelledby` pointing at the title.
 *  · Focus moves to the first focusable element on open (or the panel itself).
 *  · Tab and Shift+Tab cycle inside the dialog only.
 *  · Escape closes it, unless `dismissible` is false (a request in flight).
 *  · Focus returns to whatever opened it on close.
 *  · Body scroll is locked while open, without shifting the layout.
 *  · The backdrop is clickable, and a click there closes it only when dismissible.
 *
 * Shape: a centred panel on desktop, a bottom sheet on mobile. It is the same
 * component at both sizes, so there is one behaviour to test and one to fix.
 */

import { useCallback, useEffect, useId, useRef, type ReactNode } from "react";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export function Dialog({
  open,
  onClose,
  title,
  ariaLabel,
  description,
  children,
  footer,
  dismissible = true,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  /** The visible heading. */
  title: ReactNode;
  /**
   * The accessible name, when it must differ from the visible heading.
   *
   * A sheet titled "Remove this batch?" is still, to someone navigating by dialog
   * name, the "Remove batch" sheet — that is the terminology the rest of the app
   * and its tests use for it. Splitting the two lets the heading be a question
   * (`?`) while the landmark name stays a stable noun phrase.
   */
  ariaLabel?: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** False while a request is in flight: Escape and the backdrop stop closing it. */
  dismissible?: boolean;
  size?: "sm" | "md";
}) {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  const close = useCallback(() => {
    if (dismissible) onClose();
  }, [dismissible, onClose]);

  // Remember what opened the dialog, move focus in, and restore it on close.
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement as HTMLElement | null;
    const node = panel.current;
    if (!node) return;
    const first = node.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? node).focus({ preventScroll: true });

    return () => {
      const back = opener.current;
      opener.current = null;
      // The opener can be gone by the time the dialog closes (a row that was
      // removed, a list that re-rendered). Focus the document rather than throw.
      if (back && document.contains(back)) back.focus({ preventScroll: true });
    };
  }, [open]);

  // Scroll lock without a layout shift: pad by the width the scrollbar occupied.
  useEffect(() => {
    if (!open) return;
    const { body } = document;
    const gap = window.innerWidth - document.documentElement.clientWidth;
    const previousOverflow = body.style.overflow;
    const previousPadding = body.style.paddingRight;
    body.style.overflow = "hidden";
    if (gap > 0) body.style.paddingRight = `${gap}px`;
    return () => {
      body.style.overflow = previousOverflow;
      body.style.paddingRight = previousPadding;
    };
  }, [open]);

  // Escape and the focus trap.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const node = panel.current;
      if (!node) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (item) => item.offsetWidth > 0 || item.offsetHeight > 0 || item === document.activeElement,
      );
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey && (active === first || !node.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, close]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6"
      // A click on the backdrop closes; a click inside the panel must not bubble here.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div aria-hidden="true" className="absolute inset-0 animate-fade bg-ink/45 backdrop-blur-[1px]" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`animate-rise relative flex w-full flex-col rounded-t-md border border-rule bg-surface shadow-[0_-1px_0_0_rgba(23,32,26,0.06),0_18px_50px_-20px_rgba(23,32,26,0.4)] outline-none md:rounded-sm ${
          size === "sm" ? "md:max-w-[26rem]" : "md:max-w-[30rem]"
        } max-h-[92dvh]`}
      >
        {/* The sheet's grab rail, on mobile only. Purely decorative. */}
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-9 rounded-full bg-rule-strong md:hidden"
        />
        <div className="flex items-start justify-between gap-4 px-5 pt-4 pb-3">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="font-display text-[1.1875rem] leading-tight font-semibold tracking-[-0.01em] text-ink"
            >
              {title}
            </h2>
            {description ? (
              <div id={descriptionId} className="mt-1 text-[0.8125rem] leading-relaxed text-ink-2">
                {description}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={close}
            disabled={!dismissible}
            aria-label="Close"
            className="-mr-2 -mt-1.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xs text-ink-3 transition-colors hover:bg-sunk hover:text-ink disabled:opacity-30"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        {children ? (
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
        ) : null}
        {footer ? (
          <div
            className="border-t border-rule px-5 pt-4"
            style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}
          >
            {footer}
          </div>
        ) : (
          <div style={{ paddingBottom: "env(safe-area-inset-bottom)" }} />
        )}
      </div>
    </div>
  );
}
