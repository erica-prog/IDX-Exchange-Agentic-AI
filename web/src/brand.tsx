/** Scalable interlocking diamonds reconstructed from the supplied brand reference. */
export function BrandMark({ size = 42 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={(size * 108) / 140}
      viewBox="0 0 140 108"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M62 20 52 10 8 54 52 98 96 54 84 42"
        stroke="currentColor"
        strokeWidth="11"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m78 88 10 10 44-44-44-44-44 44 12 12"
        stroke="currentColor"
        strokeWidth="11"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
