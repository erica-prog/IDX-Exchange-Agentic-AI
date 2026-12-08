// Illustrations for homes without a photo (plan chat-ux-refresh, D150, AC-W13): a drawing matched to the property
// type, in the style of the reference prototypes. It is never a picture of the address, so it always carries the
// visible label "Illustration · no photo in the feed" and is hidden from screen readers behind that label.

type Kind = "condo" | "townhouse" | "house" | "other";

// Decorative surfaces only (never behind text): sky, slate, mint, sand; and a matching door colour.
const SKIES = ["#E0F2FE", "#F1F5F9", "#ECFDF5", "#FEF3C7"];
const DOORS = ["#2563EB", "#1E293B", "#10B981", "#D97706"];

/** The same home always gets the same colours. */
function seedOf(id: string): number {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % SKIES.length;
}

function Trees() {
  return (
    <>
      <circle cx="52" cy="128" r="16" fill="#86EFAC" />
      <circle cx="268" cy="128" r="16" fill="#86EFAC" />
    </>
  );
}

function Condo({ door }: { door: string }) {
  return (
    <g stroke="#1E293B" strokeWidth="2">
      <rect x="80" y="40" width="160" height="100" fill="#FFFFFF" />
      <rect x="72" y="32" width="176" height="10" fill="#1E293B" />
      {[96, 140, 184].map((x) => (
        <rect key={x} x={x} y="52" width="34" height="22" fill="#BFDBFE" />
      ))}
      <line x1="88" y1="80" x2="232" y2="80" />
      <rect x="96" y="96" width="40" height="22" fill="#E0F2FE" />
      <rect x="184" y="96" width="40" height="22" fill="#E0F2FE" />
      <rect x="150" y="98" width="20" height="42" fill={door} stroke="none" />
    </g>
  );
}

function Townhouse({ door }: { door: string }) {
  return (
    <g stroke="#1E293B" strokeWidth="2">
      {[78, 132, 186].map((x, i) => (
        <g key={x}>
          <polygon points={`${x},62 ${x + 28},38 ${x + 56},62`} fill="#1E293B" />
          <rect x={x} y="62" width="56" height="78" fill="#FFFFFF" />
          <rect x={x + 12} y="72" width="32" height="20" fill="#BFDBFE" />
          <rect x={x + 20} y="104" width="16" height="36" fill={i === 1 ? door : "#CBD5E1"} stroke="none" />
        </g>
      ))}
    </g>
  );
}

function House({ door }: { door: string }) {
  return (
    <g stroke="#1E293B" strokeWidth="2">
      <polygon points="88,76 160,30 232,76" fill="#1E293B" />
      <rect x="100" y="76" width="120" height="64" fill="#FFFFFF" />
      <rect x="112" y="88" width="30" height="24" fill="#BFDBFE" />
      <rect x="178" y="88" width="30" height="24" fill="#BFDBFE" />
      <rect x="150" y="104" width="20" height="36" fill={door} stroke="none" />
    </g>
  );
}

/** `bare` draws the picture alone, for a thumbnail whose label says the rest (D173's user-bubble chip). */
export function HomeArt({ id, kind = "other", compact = false, bare = false }: { id: string; kind?: Kind; compact?: boolean; bare?: boolean }) {
  const seed = seedOf(id);
  const door = DOORS[seed]!;
  return (
    <figure className={`home-art${compact ? " compact" : ""}`}>
      <svg viewBox="0 0 320 160" aria-hidden="true" focusable="false" preserveAspectRatio="xMidYMid slice">
        <rect width="320" height="160" fill={SKIES[seed]} />
        <rect y="140" width="320" height="20" fill="#E2E8F0" />
        <Trees />
        {kind === "condo" ? <Condo door={door} /> : kind === "townhouse" ? <Townhouse door={door} /> : <House door={door} />}
      </svg>
      {bare ? null : <figcaption className="home-art-label">{compact ? "Illustration" : "Illustration · no photo in the feed"}</figcaption>}
    </figure>
  );
}
