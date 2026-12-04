const POINTS = 40;

/** A rising, wavy line in a 1000×300 box: a stylised traffic chart. Decorative, not real data. */
const COORDS = Array.from({ length: POINTS }, (_, i) => {
  const x = (i / (POINTS - 1)) * 1000;
  const y = 230 - i * 3.2 - 38 * Math.sin(i * 0.55) - 18 * Math.sin(i * 1.7 + 1);
  return [x, Math.max(20, Math.min(280, y))] as const;
});

const PATH = COORDS.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
const AREA = `${PATH} L1000 300 L0 300 Z`;
/** Peaks that get a glowing dot */
const PEAKS = COORDS.filter(([, y], i) => i > 0 && i < POINTS - 1 && y < COORDS[i - 1][1] && y < COORDS[i + 1][1]);

/** Glowing line chart drawn behind the real-time section. */
export default function SignalLine() {
  return (
    <svg aria-hidden viewBox="0 0 1000 300" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
      <defs>
        <linearGradient id="signal-stroke" x1="0" x2="1">
          <stop offset="0%" stopColor="#60a5fa" />
          <stop offset="55%" stopColor="#22d3ee" />
          <stop offset="100%" stopColor="#34d399" />
        </linearGradient>
        <linearGradient id="signal-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.25" />
          <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[75, 150, 225].map((y) => (
        <line key={y} x1="0" x2="1000" y1={y} y2={y} stroke="#94a3b8" strokeOpacity="0.08" vectorEffect="non-scaling-stroke" />
      ))}
      <path d={AREA} fill="url(#signal-fill)" />
      {/* A wide, faint copy of the line stands in for a blur filter, which is slow on phones */}
      <path d={PATH} fill="none" stroke="url(#signal-stroke)" strokeOpacity="0.25" strokeWidth="10" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <path
        d={PATH}
        pathLength={1}
        fill="none"
        stroke="url(#signal-stroke)"
        strokeWidth="2"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        className="motion-safe:animate-line-draw [stroke-dasharray:1]"
      />
      {PEAKS.map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r="3" fill="#a5f3fc" className="drop-shadow-[0_0_6px_#22d3ee]" />
      ))}
    </svg>
  );
}
