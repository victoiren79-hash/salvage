/**
 * Form primitives.
 *
 * Soft filled fields on glass, with a clear label and a message slot that always
 * exists so validation never moves the form under the vendor's finger.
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
  error?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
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
        <span className="pl-1 text-[0.8125rem] font-medium text-ink-2">{label}</span>
        <span className="relative flex items-center">
          {control}
          {suffix ? (
            <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-4">
              {suffix}
            </span>
          ) : null}
        </span>
      </label>
      <div id={messageId} className="min-h-[1.0625rem] pl-1">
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
        "min-h-[3.5rem] w-full rounded-[15px] border bg-white/[0.045] px-4 font-sans text-[1rem] font-medium text-ink " +
        "transition-[border-color,background-color,box-shadow] placeholder:font-normal placeholder:text-ink-3/60 " +
        "hover:bg-white/[0.06] focus:outline-none focus:ring-4 " +
        (invalid
          ? "border-brick/40 bg-brick/10 focus:border-brick/60 focus:ring-brick/10"
          : "border-white/10 focus:border-brand/40 focus:bg-white/[0.07] focus:ring-brand/10") +
        " " +
        className
      }
      {...rest}
    />
  );
}

/** A soft pill. State is shown with fill, text, and a check. */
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
        "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-[0.8125rem] " +
        "font-semibold transition-[background-color,color,border-color] duration-200 " +
        "disabled:cursor-not-allowed disabled:opacity-40 " +
        (pressed
          ? "border-brand/40 bg-brand/15 text-brand shadow-[0_0_20px_-8px_rgba(240,180,92,0.5)]"
          : "border-white/10 bg-white/[0.04] text-ink-2 hover:border-white/20 hover:text-ink") +
        " " +
        className
      }
    >
      {icon}
      {children}
      {pressed ? <Icon name="check" size={13} strokeWidth={2.8} className="ml-0.5 shrink-0" /> : null}
    </button>
  );
}

/** A pill switch: label on the left, the switch on the right. */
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
        <span className="block text-[0.875rem] font-medium text-ink">{label}</span>
        {hint ? <span className="mt-0.5 block text-[0.75rem] leading-snug text-ink-3">{hint}</span> : null}
      </span>
      <span className="relative inline-flex h-7 w-12 shrink-0 items-center">
        <span
          aria-hidden="true"
          className={`absolute inset-0 rounded-full border transition-colors duration-200 ${
            checked ? "border-brand/40 bg-brand/25" : "border-white/10 bg-white/10"
          }`}
        />
        <span
          aria-hidden="true"
          className={`absolute top-1/2 h-[1.3rem] w-[1.3rem] -translate-y-1/2 rounded-full transition-all duration-200 ${
            checked
              ? "left-[1.5rem] bg-brand shadow-[0_0_12px_rgba(240,180,92,0.5)]"
              : "left-[0.2rem] bg-[#8a938b]"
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
