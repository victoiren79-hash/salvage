/**
 * Buttons.
 *
 * Three levels, and the weight difference between them is deliberate: a screen
 * gets at most one `primary`. Everything else is `secondary` (a ruled box) or
 * `quiet` (text with a rule under it on hover). `danger` is never used for
 * anything reversible.
 *
 * Loading is a property of the button, not of its label: the label stays, the
 * button reports `aria-busy`, and a hairline progress rule runs under it. A
 * button whose text becomes "…" loses its accessible name at exactly the moment
 * a screen reader user most needs it.
 */

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";
export type ButtonSize = "md" | "lg";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: IconName;
  iconAfter?: IconName;
  full?: boolean;
  children: ReactNode;
};

const BASE =
  "relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap " +
  "font-sans font-semibold transition-[background-color,border-color,color,opacity] duration-150 " +
  "disabled:cursor-not-allowed disabled:opacity-45";

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-brand text-on-brand border border-brand hover:bg-brand-bright hover:border-brand-bright " +
    "active:bg-brand shadow-[0_6px_18px_-10px_rgba(15,107,60,0.8)]",
  secondary:
    "bg-surface text-ink border border-rule-strong hover:border-ink hover:bg-sunk " +
    "active:bg-sunk",
  quiet:
    "bg-transparent text-ink-2 border border-transparent hover:text-ink hover:bg-sunk/70 " +
    "active:bg-sunk",
  danger:
    "bg-brick text-white border border-brick hover:bg-brick-ink hover:border-brick-ink",
};

const SIZES: Record<ButtonSize, string> = {
  md: "min-h-11 px-4 text-[0.875rem] rounded-full",
  lg: "min-h-12 px-5 text-[0.9375rem] rounded-full",
};

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  icon,
  iconAfter,
  full = false,
  className = "",
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={`${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${full ? "w-full" : ""} ${className}`}
      {...rest}
    >
      {icon ? <Icon name={icon} size={size === "lg" ? 19 : 17} /> : null}
      <span>{children}</span>
      {iconAfter ? <Icon name={iconAfter} size={size === "lg" ? 19 : 17} /> : null}
      {loading ? (
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-px overflow-hidden bg-current/20"
        >
          <span className="block h-px w-1/2 animate-[salvage-sweep_900ms_linear_infinite] bg-current" />
        </span>
      ) : null}
    </button>
  );
}

/**
 * A text link styled as an action. Used for "Back", "Correct this batch" and the
 * other navigational asides that should not compete with a real button.
 */
export function TextAction({
  icon,
  children,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: IconName; children: ReactNode }) {
  return (
    <button
      type="button"
      className={
        "inline-flex min-h-11 items-center gap-1.5 text-[0.8125rem] font-medium text-ink-2 " +
        "underline decoration-rule-strong decoration-1 underline-offset-[5px] " +
        "transition-colors hover:text-brand hover:decoration-brand-bright " +
        className
      }
      {...rest}
    >
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </button>
  );
}
