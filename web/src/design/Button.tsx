/**
 * Buttons.
 *
 * One filled action per screen. The fill is ledger green; everything else is
 * either a ruled outline or a text action. Loading is a property of the button,
 * never its label: the text stays, `aria-busy` is set, and a hairline sweeps
 * beneath it.
 */

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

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
  "font-sans font-semibold tracking-[0.01em] transition-[background-color,border-color,color,transform] duration-150 " +
  "active:translate-y-px disabled:pointer-events-none disabled:opacity-40";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "border border-brand bg-brand text-on-brand hover:border-brand-bright hover:bg-brand-bright",
  secondary: "border border-ink bg-transparent text-ink hover:bg-sunk",
  quiet: "border border-transparent bg-transparent text-ink-2 hover:bg-sunk/70 hover:text-ink",
  danger: "border border-brick/40 bg-brick-tint text-brick-ink hover:border-brick/60 hover:bg-[#efd3cb]",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "min-h-11 rounded-[3px] px-3.5 text-[0.75rem] uppercase tracking-[0.08em]",
  md: "min-h-12 rounded-[3px] px-5 text-[0.8125rem] uppercase tracking-[0.06em]",
  lg: "min-h-[3.5rem] rounded-[3px] px-6 text-[0.875rem] uppercase tracking-[0.05em]",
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
      {icon ? <Icon name={icon} size={size === "lg" ? 18 : 16} strokeWidth={2} /> : null}
      <span>{children}</span>
      {iconAfter ? <Icon name={iconAfter} size={size === "lg" ? 18 : 16} strokeWidth={2} /> : null}
      {loading ? (
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-px overflow-hidden bg-current/20">
          <span className="block h-px w-1/2 animate-[salvage-sweep_900ms_linear_infinite] bg-current" />
        </span>
      ) : null}
    </button>
  );
}

/**
 * A text action for the asides: Back, Correct, Remove. It keeps the 44px target
 * without drawing a box around something that should not compete.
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
        "inline-flex min-h-11 items-center gap-2 rounded-[2px] px-1 text-[0.75rem] font-semibold uppercase tracking-[0.07em] text-ink-2 " +
        "transition-colors hover:text-tomato-ink active:text-tomato-ink " +
        className
      }
      {...rest}
    >
      {icon ? <Icon name={icon} size={15} strokeWidth={2} /> : null}
      {children}
    </button>
  );
}
