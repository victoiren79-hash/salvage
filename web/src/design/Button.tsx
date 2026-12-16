/**
 * Buttons.
 *
 * One filled primary per screen. Everything else is a calm tinted rectangle or a
 * text action, the way a native app separates the one thing to do from the things
 * you may do. Loading is a property of the button, never its label: the text
 * stays, `aria-busy` is set, and a hairline sweeps beneath it.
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
  "font-sans font-semibold transition-[background-color,border-color,color,transform] duration-150 " +
  "active:scale-[0.985] disabled:pointer-events-none disabled:opacity-40";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-brand text-on-brand hover:bg-brand-bright active:bg-brand-deep",
  secondary: "bg-sunk text-ink hover:bg-[#e5e7e0] active:bg-[#dfe2da]",
  quiet: "bg-transparent text-ink-2 hover:bg-sunk/80 hover:text-ink active:bg-sunk",
  danger: "bg-brick-tint text-brick-ink hover:bg-[#fbdcd8] active:bg-[#f7cdc8]",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "min-h-11 px-4 text-[0.875rem] rounded-[12px]",
  md: "min-h-11 px-4 text-[0.9375rem] rounded-[14px]",
  lg: "min-h-[3.25rem] px-5 text-[1rem] rounded-[14px]",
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
      {icon ? <Icon name={icon} size={size === "lg" ? 19 : 17} strokeWidth={2} /> : null}
      <span>{children}</span>
      {iconAfter ? <Icon name={iconAfter} size={size === "lg" ? 19 : 17} strokeWidth={2} /> : null}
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
        "inline-flex min-h-11 items-center gap-1.5 rounded-[10px] px-1 text-[0.875rem] font-semibold text-ink-2 " +
        "transition-colors hover:text-brand active:text-brand-deep " +
        className
      }
      {...rest}
    >
      {icon ? <Icon name={icon} size={16} strokeWidth={2} /> : null}
      {children}
    </button>
  );
}
