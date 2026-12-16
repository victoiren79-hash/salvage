/**
 * Form primitives.
 *
 * Ledger fields: a label in small caps, a number written on a ruled line, and a
 * message slot that always exists so validation never moves the form under the
 * vendor's finger. The message is wired to the control three ways:
 * `aria-describedby`, `aria-invalid` and `role="alert"`.
 */

import {
  cloneElement,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { Icon } from "./Icon";

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
  suffix,
}: {
  label: ReactNode;
  hint?: ReactNode;
  /** A message, or undefined. When present it replaces the hint and is announced. */
  error?: ReactNode;
  /** Exactly one control. It receives `aria-describedby` and `aria-invalid`. */
  children: ReactNode;
  htmlFor?: string;
  /** A unit rendered inside the control's right edge, e.g. "kg". */
  suffix?: ReactNode;
}) {
  const messageId = useId();
  const hasError = Boolean(error);

  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        "aria-describedby": messageId,
        "aria-invalid": hasError || undefined,
      })
    : children;

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="flex flex-col gap-1.5">
        <span className="eyebrow text-ink-3">{label}</span>
        <span className="relative flex items-center">
          {control}
          {suffix ? (
            <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-0.5 pb-0.5">
              {suffix}
            </span>
          ) : null}
        </span>
      </label>
      <div id={messageId} className="min-h-[1.0625rem]">
        {hasError ? (
          <p role="alert" className="flex items-start gap-1.5 text-[0.75rem] leading-snug font-medium text-brick-ink">
            <Icon name="alert" size={13} strokeWidth={2.2} className="mt-[2px] shrink-0" />
            {error}
          </p>
        ) : hint ? (
          <p className="text-[0.75rem] leading-snug text-ink-3">{hint}</p>
        ) : null}
      </div>
    </div>
  );
}

export function Input({
  invalid = false,
  className = "",
  ref,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean; ref?: Ref<HTMLInputElement> }) {
  return (
    <input
      ref={ref}
      className={
        "min-h-[3.25rem] w-full rounded-none border-0 border-b bg-transparent px-0.5 pb-1 font-sans text-[1.125rem] font-medium text-ink " +
        "transition-[border-color,background-color] placeholder:font-normal placeholder:text-ink-3/60 " +
        "focus:outline-none focus:ring-0 disabled:opacity-50 " +
        (invalid ? "border-brick bg-brick-tint/30" : "border-rule-strong focus:border-tomato") +
        " " +
        className
      }
      {...rest}
    />
  );
}

/**
 * A selection chip. It reports state through `aria-pressed` and shows that state
 * with a filled surface **and** a check glyph, so a selection is never colour alone.
 */
export function Choice({
  pressed,
  children,
  icon,
  onClick,
  disabled,
  className = "",
}: {
  pressed: boolean;
  children: ReactNode;
  icon?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      className={
        "inline-flex min-h-11 items-center gap-1.5 rounded-[3px] border px-3.5 text-[0.75rem] " +
        "font-semibold uppercase tracking-[0.06em] transition-[background-color,color,border-color] duration-150 " +
        "disabled:cursor-not-allowed disabled:opacity-40 " +
        (pressed
          ? "border-ink bg-ink text-paper "
          : "border-rule-strong bg-transparent text-ink-2 hover:border-ink hover:text-ink ") +
        className
      }
    >
      {icon}
      {children}
      {pressed ? <Icon name="check" size={13} strokeWidth={2.6} className="ml-0.5 shrink-0" /> : null}
    </button>
  );
}

/**
 * A checkbox row: label on the left, a drawn square on the right, the whole row
 * clickable. The native checkbox is present and focusable but visually replaced,
 * so the platform's semantics and the design agree.
 */
export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4 py-2">
      <span className="min-w-0">
        <span className="block text-[0.875rem] font-semibold text-ink">{label}</span>
        {hint ? <span className="mt-0.5 block text-[0.75rem] leading-snug text-ink-3">{hint}</span> : null}
      </span>
      <span className="relative inline-flex h-6 w-6 shrink-0 items-center justify-center border border-rule-strong bg-surface">
        {checked ? <Icon name="check" size={15} strokeWidth={2.6} className="text-brand" /> : null}
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </span>
    </label>
  );
}
