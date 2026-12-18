/**
 * Buttons.
 *
 * One honey-filled action per screen, soft and lifted. Everything else is a
 * translucent glass rectangle or a text action. Loading is a property of the
 * button, never its label.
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
  "font-sans font-semibold transition-[background-color,border-color,color,transform,box-shadow] duration-200 " +
  "active:scale-[0.985] disabled:pointer-events-none disabled:opacity-40";

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-[linear-gradient(140deg,#F8CD80,#E29A3F)] text-on-brand shadow-[0_14px_30px_-12px_rgba(240,180,92,0.55),inset_0_1px_0_rgba(255,255,255,0.35)] hover:-translate-y-px hover:shadow-[0_18px_38px_-12px_rgba(240,180,92,0.65)]",
  secondary:
    "border border-white/10 bg-white/[0.045] text-ink-2 hover:border-white/20 hover:bg-white/[0.075] hover:text-ink",
  quiet: "bg-transparent text-ink-2 hover:bg-white/[0.05] hover:text-ink",
  danger: "border border-brick/30 bg-brick/12 text-brick-ink hover:bg-brick/18",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "min-h-11 rounded-[13px] px-4 text-[0.8125rem]",
  md: "min-h-12 rounded-[15px] px-5 text-[0.875rem]",
  lg: "min-h-[3.5rem] rounded-[16px] px-6 text-[0.9375rem]",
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
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-px overflow-hidden bg-current/20">
          <span className="block h-px w-1/2 animate-[salvage-sweep_900ms_linear_infinite] bg-current" />
        </span>
      ) : null}
    </button>
  );
}

/** A text action for the asides: Back, Correct, Remove. */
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
        "inline-flex min-h-11 items-center gap-2 rounded-[12px] px-1.5 text-[0.8125rem] font-semibold text-ink-2 " +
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
