/**
 * The icon set. One family: 24-unit grid, 1.75 stroke, round caps and joins,
 * no fills except deliberate dots. Every icon is drawn here rather than imported,
 * so the family cannot drift and the bundle carries nothing we do not use.
 *
 * Icons are always decorative (`aria-hidden`); the text beside them carries the
 * meaning. An icon is never the only signal for a state.
 */

import type { SVGProps } from "react";

export type IconName =
  | "scan"
  | "box"
  | "ledger"
  | "leaf"
  | "warning"
  | "alert"
  | "check"
  | "close"
  | "chevron-right"
  | "chevron-down"
  | "arrow-left"
  | "camera"
  | "plus"
  | "minus"
  | "info"
  | "clock"
  | "tag"
  | "factory"
  | "feed"
  | "compost"
  | "trash"
  | "sliders"
  | "wifi-off"
  | "user"
  | "arrow-right"
  | "refresh"
  | "more";

const PATHS: Record<IconName, React.ReactNode> = {
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 1 1-2.3-5.7" />
      <path d="M20 4.5V11h-6.5" />
    </>
  ),
  scan: (
    <>
      <path d="M4 8.5V6a2 2 0 0 1 2-2h2.5" />
      <path d="M15.5 4H18a2 2 0 0 1 2 2v2.5" />
      <path d="M20 15.5V18a2 2 0 0 1-2 2h-2.5" />
      <path d="M8.5 20H6a2 2 0 0 1-2-2v-2.5" />
      <circle cx="12" cy="12" r="3.25" />
    </>
  ),
  box: (
    <>
      <path d="M3.5 8.2 12 3.6l8.5 4.6v7.6L12 20.4l-8.5-4.6z" />
      <path d="M3.5 8.2 12 12.8l8.5-4.6" />
      <path d="M12 12.8v7.6" />
    </>
  ),
  ledger: (
    <>
      <path d="M4 20h16" />
      <path d="M7 20v-5.5" />
      <path d="M11.5 20V9.5" />
      <path d="M16 20v-8" />
      <path d="M20.5 20V6" />
    </>
  ),
  leaf: (
    <>
      <path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z" />
      <path d="M5 19 15 9" />
    </>
  ),
  warning: (
    <>
      <path d="M12 4.2 2.9 20h18.2z" />
      <path d="M12 10v4.6" />
      <circle cx="12" cy="17.2" r="0.1" />
    </>
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="8.75" />
      <path d="M12 7.4v5.4" />
      <circle cx="12" cy="16.2" r="0.1" />
    </>
  ),
  check: <path d="M4.5 12.6 9.6 17.7 19.5 6.8" />,
  close: (
    <>
      <path d="M6 6l12 12" />
      <path d="M18 6 6 18" />
    </>
  ),
  "chevron-right": <path d="M9.5 5.5 16 12l-6.5 6.5" />,
  "chevron-down": <path d="M5.5 9.5 12 16l6.5-6.5" />,
  "arrow-left": (
    <>
      <path d="M20 12H4.5" />
      <path d="M10.5 5.5 4 12l6.5 6.5" />
    </>
  ),
  "arrow-right": (
    <>
      <path d="M4 12h15.5" />
      <path d="M13.5 5.5 20 12l-6.5 6.5" />
    </>
  ),
  camera: (
    <>
      <path d="M3.5 7.5h3l1.8-2.2h7.4l1.8 2.2h3V19h-17z" />
      <circle cx="12" cy="13" r="3.4" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  minus: <path d="M5 12h14" />,
  info: (
    <>
      <circle cx="12" cy="12" r="8.75" />
      <path d="M12 11v5.4" />
      <circle cx="12" cy="7.9" r="0.1" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.75" />
      <path d="M12 7.2V12l3.4 2" />
    </>
  ),
  tag: (
    <>
      <path d="M4 4h7.2l8.3 8.3-7.2 7.2L4 11.2z" />
      <circle cx="8.4" cy="8.4" r="0.1" />
    </>
  ),
  factory: (
    <>
      <path d="M3.5 20V10l5 3.2V10l5 3.2V10l7 4.4V20z" />
      <path d="M3.5 20h17" />
    </>
  ),
  feed: (
    <>
      <path d="M5 20c0-6 3-9 8-11" />
      <path d="M9 20c0-4 2.5-6.5 7-7.5" />
      <path d="M4 20h16" />
    </>
  ),
  compost: (
    <>
      <path d="M12 20c0-4.5 2.4-7 6.5-7.5-0.5 4.6-3 7.2-6.5 7.5z" />
      <path d="M12 20c0-4.5-2.4-7-6.5-7.5.5 4.6 3 7.2 6.5 7.5z" />
      <path d="M12 20V9" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V4.8h5V7" />
      <path d="M6.8 7 8 20h8l1.2-13" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 8h10" />
      <path d="M18 8h2" />
      <path d="M4 16h4" />
      <path d="M12 16h8" />
      <circle cx="16" cy="8" r="2" />
      <circle cx="10" cy="16" r="2" />
    </>
  ),
  "wifi-off": (
    <>
      <path d="M3 4l18 16" />
      <path d="M8.5 15.5a5 5 0 0 1 7 0" />
      <path d="M5 12.2a10.5 10.5 0 0 1 3.4-2.1" />
      <path d="M12.6 9.7a10.5 10.5 0 0 1 6.4 2.5" />
      <circle cx="12" cy="19" r="0.1" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.6" r="3.6" />
      <path d="M5 20c.6-3.6 3.4-5.6 7-5.6s6.4 2 7 5.6" />
    </>
  ),
};

export type IconProps = Omit<SVGProps<SVGSVGElement>, "name"> & {
  name: IconName;
  /** Pixel size. The grid is 24; 16, 18 and 20 are the sizes used in the app. */
  size?: number;
  strokeWidth?: number;
};

export function Icon({ name, size = 20, strokeWidth = 1.75, className = "", ...rest }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className}`}
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}
