/**
 * Form primitives.
 *
 * Native fields: a quiet filled surface, a clear label, and the message slot that
 * always exists so validation never moves the form under the user's finger. The
 * message is wired to the control three ways: `aria-describedby`, `aria-invalid`
 * and `role="alert"`.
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
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="flex flex-col gap-1.5">
        <span className="pl-0.5 text-[0.8125rem] font-medium text-ink-2">{label}</span>
        <span className="relative flex items-center">
          {control}
          {suffix ? (
            <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-4">
              {suffix}
            </span>
          ) : null}
        </span>
      </label>
      <div id={messageId} className="min-h-[1.0625rem] pl-0.5">
        {hasError ? (
          <p
            role="alert"
            className="flex items-start gap-1.5 text-[0.75rem] leading-snug font-medium text-brick-ink"
          >
            <svg
              viewBox="0 0 24 24"
              width="13"
              height="13"
              className="mt-[2px] shrink-0"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7.5v5.5" />
            </svg>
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
        "min-h-[3.25rem] w-full rounded-[14px] border bg-sunk px-4 font-sans text-[1.0625rem] font-medium text-ink " +
        "transition-[border-color,background-color,box-shadow] placeholder:font-normal placeholder:text-ink-3/70 " +
        "hover:bg-[#eaece6] focus:border-rule-strong focus:bg-surface focus:outline-none focus:ring-4 focus:ring-brand/10 " +
        "disabled:opacity-50 " +
        (invalid ? "border-brick/40 bg-brick-tint/50" : "border-transparent ") +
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
        "inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-[0.875rem] " +
        "font-semibold transition-[background-color,color,box-shadow] duration-150 " +
        "disabled:cursor-not-allowed disabled:opacity-40 " +
        (pressed
          ? "bg-ink text-white shadow-[0_1px_2px_rgba(23,26,23,0.18)] "
          : "bg-sunk text-ink-2 hover:bg-[#e7e9e2] hover:text-ink ") +
        className
      }
    >
      {icon}
      {children}
      {pressed ? (
        <svg
          viewBox="0 0 24 24"
          width="14"
          height="14"
          className="ml-0.5 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4.5 12.5 9.5 17.5 19.5 7" />
        </svg>
      ) : null}
    </button>
  );
}

/**
 * A toggle row: label on the left, a drawn switch on the right, the whole row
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
    <label
      className={`flex min-h-12 cursor-pointer items-center justify-between gap-4 rounded-[14px] px-1 py-2 transition-colors`}
    >
      <span className="min-w-0">
        <span className="block text-[0.9375rem] font-medium text-ink">{label}</span>
        {hint ? (
          <span className="mt-0.5 block text-[0.75rem] leading-snug text-ink-3">{hint}</span>
        ) : null}
      </span>
      <span className="relative inline-flex h-[1.9rem] w-[3.15rem] shrink-0 items-center">
        <span
          aria-hidden="true"
          className={`absolute inset-0 rounded-full transition-colors duration-200 ${
            checked ? "bg-brand" : "bg-[#d9dcd4]"
          }`}
        />
        <span
          aria-hidden="true"
          className={`absolute top-1/2 h-[1.55rem] w-[1.55rem] -translate-y-1/2 rounded-full bg-white shadow-[0_2px_4px_rgba(23,26,23,0.18)] transition-[left] duration-200 ${
            checked ? "left-[1.5rem]" : "left-[0.175rem]"
          }`}
        />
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
