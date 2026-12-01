// The Projects page's picture: a clapperboard drawn in the blob's style (same
// line, ink, brand colours and ground line). Sparkles when everything's on track.

export function Clapper({ cheer = false, size = 52 }: { cheer?: boolean; size?: number }) {
  const line = { stroke: "var(--blob-ink)", strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg className="clapper" viewBox="0 0 100 124" width={size} height={size * 1.24} aria-hidden style={{ overflow: "visible", flex: "none" }}>
      {cheer && (
        <>
          <path d="M8 14 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" fill="var(--p-amber)" />
          <path d="M92 10 l1.6 4 4 1.6 -4 1.6 -1.6 4 -1.6 -4 -4 -1.6 4 -1.6z" fill="var(--p-salmon)" />
        </>
      )}
      <g {...line}>
        <path d="M30 88 L26 110 M70 88 L74 110" fill="none" />
        <rect x="16" y="46" width="68" height="44" rx="10" fill="var(--p-navy)" />
        <path d="M26 60 h30 M26 70 h20" fill="none" stroke="#fff" />
        <circle cx="68" cy="68" r="7" fill="var(--p-amber)" />
        <g className="clapper-top" transform="rotate(-14 16 42)">
          <rect x="16" y="30" width="68" height="13" rx="4" fill="#fff" />
          <path d="M28 30 l-6 13 M44 30 l-6 13 M60 30 l-6 13 M76 30 l-6 13" fill="none" />
        </g>
      </g>
      <path d="M14 114 H86" {...line} strokeWidth={1.8} />
    </svg>
  );
}
