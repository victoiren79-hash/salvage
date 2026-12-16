/**
 * Form primitives.
 *
 * A field is a label, a control and a message slot, and the message slot always
 * exists so validation never changes the height of the form under the user's
 * finger. The message is wired to its control three ways: `aria-describedby` so a
 * screen reader reads it with the field, `aria-invalid` so the control's state is
 * announced, and `role="alert"` so it is spoken the moment it appears.
 *
 * The old form linked none of these: an error was a `<p>` that happened to be
 * nearby, and a red border told sighted users what assistive technology never
 * heard.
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

  // The control gets the description and the invalid state here, so no caller has
  // to remember to pass them and no two callers can wire them differently.
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        "aria-describedby": messageId,
        "aria-invalid": hasError || undefined,
      })
    : children;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="flex flex-col gap-1.5">
        <span className="text-[0.75rem] font-semibold text-ink-2">{label}</span>
        <span className="relative flex items-center">
          {control}
          {suffix ? (
            <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3.5">
              {suffix}
            </span>
          ) : null}
        </span>
      </label>
      <div id={messageId} className="min-h-[1.125rem]">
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
        "min-h-12 w-full rounded-[14px] border bg-surface px-3.5 font-sans text-[0.9375rem] text-ink " +
        "transition-[border-color,background-color,box-shadow] placeholder:text-ink-3/70 " +
        "hover:border-rule-strong focus:border-brand focus:bg-surface focus:outline-none focus:ring-4 focus:ring-brand/10 " +
        "disabled:opacity-50 " +
        (invalid ? "border-brick-ink bg-brick-tint/40 " : "border-rule ") +
        className
      }
      {...rest}
    />
  );
}

/**
 * A choice chip: the condition, the quantity presets, a what-if toggle. It reports
 * state through `aria-pressed` and shows that state with a filled surface **and** a
 * check glyph, so a selection is never colour alone.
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
        "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-[0.8125rem] " +
        "font-semibold transition-[background-color,border-color,color] duration-150 " +
        "disabled:cursor-not-allowed disabled:opacity-45 " +
        (pressed
          ? "border-brand bg-brand text-on-brand "
          : "border-rule-strong bg-surface text-ink hover:border-ink hover:bg-sunk/60 ") +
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
      className={`flex min-h-12 cursor-pointer items-center justify-between gap-4 rounded-[14px] border px-3.5 py-2.5 transition-colors ${
        checked ? "border-brand/45 bg-brand-tint/60" : "border-rule bg-surface hover:border-rule-strong"
      }`}
    >
      <span className="min-w-0">
        <span className="block text-[0.875rem] font-medium text-ink">{label}</span>
        {hint ? (
          <span className="mt-0.5 block text-[0.75rem] leading-snug text-ink-3">{hint}</span>
        ) : null}
      </span>
      <span className="relative inline-flex h-6 w-11 shrink-0 items-center">
        <span
          aria-hidden="true"
          className={`absolute inset-0 rounded-full border transition-colors duration-150 ${
            checked ? "border-brand bg-brand" : "border-rule-strong bg-sunk"
          }`}
        />
        {/*
          The knob is positioned from its own top edge as well as its left, so it
          centres in the track. It previously set only `left`, which leaves `top:
          auto` and places the knob wherever its static position happened to be —
          which put it outside the track.
        */}
        <span
          aria-hidden="true"
          className={`absolute top-1/2 h-[18px] w-[18px] -translate-y-1/2 rounded-full bg-surface shadow-sm transition-[left] duration-150 ${
            checked ? "left-[22px]" : "left-[2px]"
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
