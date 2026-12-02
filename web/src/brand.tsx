import { useId } from "react";

/**
 * The interlocking diamonds with the brand gradient (spec 6.5, plan chat-ux-refresh D149): the left link runs
 * coral to gold, the right link yellow-green through teal to sky blue. One mark for every page (AC-W11).
 * Each instance gets its own gradient ids, so several marks on one page never share or clash.
 */
export function BrandMark({ size = 42 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  const left = `brand-left-${id}`;
  const right = `brand-right-${id}`;
  return (
    <svg
      width={size}
      height={(size * 108) / 140}
      viewBox="0 0 140 108"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className="brand-mark"
    >
      <defs>
        <linearGradient id={left} x1="8" y1="10" x2="96" y2="98" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F25C54" />
          <stop offset="0.55" stopColor="#F59E0B" />
          <stop offset="1" stopColor="#F7B801" />
        </linearGradient>
        <linearGradient id={right} x1="44" y1="10" x2="132" y2="98" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#A3C93A" />
          <stop offset="0.5" stopColor="#14B8A6" />
          <stop offset="1" stopColor="#3B82F6" />
        </linearGradient>
      </defs>
      <path
        d="M62 20 52 10 8 54 52 98 96 54 84 42"
        stroke={`url(#${left})`}
        strokeWidth="11"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m78 88 10 10 44-44-44-44-44 44 12 12"
        stroke={`url(#${right})`}
        strokeWidth="11"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
