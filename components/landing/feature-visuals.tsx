// Small illustrations for the landing page's feature cards, drawn with plain
// divs and SVG. The numbers are sample data, not anyone's real traffic.

const BARS = [34, 42, 38, 51, 47, 58, 55, 63, 60, 72, 68, 79, 74, 92];

/** Two weeks of page views as a bar chart, today's bar lit. */
export function TrafficBars() {
  return (
    <div className="rounded-xl border border-blue-400/15 bg-blue-950/30 p-4">
      <div className="mb-3 flex items-baseline justify-between text-xs">
        <span className="text-neutral-400">Page views · last 14 days</span>
        <span className="font-semibold text-emerald-400">+24%</span>
      </div>
      <div className="flex h-24 items-end gap-1.5">
        {BARS.map((height, i) => (
          <span
            key={i}
            style={{ height: `${height}%` }}
            className={
              i === BARS.length - 1
                ? "flex-1 rounded-sm bg-gradient-to-t from-blue-400 to-emerald-300 shadow-[0_0_12px_rgba(96,165,250,0.6)]"
                : "flex-1 rounded-sm bg-blue-400/30"
            }
          />
        ))}
      </div>
    </div>
  );
}

const COUNTRIES = [
  { code: "US", name: "United States", share: 38 },
  { code: "DE", name: "Germany", share: 17 },
  { code: "IN", name: "India", share: 12 },
  { code: "BR", name: "Brazil", share: 9 },
];

/** Top countries with a share bar each, plus device and browser chips. */
export function AudienceCountries() {
  return (
    <div className="rounded-xl border border-emerald-400/15 bg-emerald-950/20 p-4">
      <ul className="flex flex-col gap-3">
        {COUNTRIES.map(({ code, name, share }) => (
          <li key={code} className="flex items-center gap-3 text-sm">
            <span className="w-7 rounded bg-emerald-500/15 py-0.5 text-center text-[11px] font-semibold text-emerald-300">{code}</span>
            <span className="w-28 shrink-0 text-neutral-300">{name}</span>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
              <span style={{ width: `${(share / COUNTRIES[0].share) * 100}%` }} className="block h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-300" />
            </span>
            <span className="w-9 text-right text-neutral-400">{share}%</span>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2 text-xs">
        {["Desktop 64%", "Chrome 58%", "macOS 31%"].map((chip) => (
          <span key={chip} className="rounded-full border border-emerald-400/20 px-2.5 py-1 text-emerald-200/80">
            {chip}
          </span>
        ))}
      </div>
    </div>
  );
}

const EVENTS = [
  { dot: "bg-emerald-400", title: "New Signup", detail: "Pro plan · from Google", time: "now" },
  { dot: "bg-red-400", title: "Payment Failed", detail: "Card declined · $49.00", time: "2m" },
  { dot: "bg-purple-400", title: "Export Finished", detail: "1,204 rows · CSV", time: "5m" },
];

/** Event alerts as they'd arrive in a Discord DM. */
export function EventAlerts() {
  return (
    <ul className="flex flex-col gap-2.5">
      {EVENTS.map(({ dot, title, detail, time }) => (
        <li key={title} className="flex items-center gap-3 rounded-xl border border-purple-400/15 bg-purple-950/30 px-4 py-3">
          <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-semibold text-white">{title}</span>
            <span className="truncate text-xs text-neutral-400">{detail}</span>
          </span>
          <span className="text-xs text-neutral-500">{time}</span>
        </li>
      ))}
    </ul>
  );
}

const SCORES = [
  { label: "Performance", score: 98 },
  { label: "Accessibility", score: 95 },
  { label: "SEO", score: 100 },
];

/** Lighthouse-style score rings. */
export function LighthouseRings() {
  const r = 22;
  const circumference = 2 * Math.PI * r;
  return (
    <div className="grid grid-cols-3 gap-2">
      {SCORES.map(({ label, score }) => (
        <div key={label} className="flex flex-col items-center gap-2">
          <svg viewBox="0 0 56 56" className="h-16 w-16 -rotate-90">
            <circle cx="28" cy="28" r={r} fill="none" strokeWidth="5" className="stroke-emerald-400/15" />
            <circle
              cx="28"
              cy="28"
              r={r}
              fill="none"
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - score / 100)}
              className="stroke-emerald-400"
            />
            <text x="28" y="28" dy="0.35em" textAnchor="middle" transform="rotate(90 28 28)" className="fill-white text-[15px] font-semibold">
              {score}
            </text>
          </svg>
          <span className="text-xs text-neutral-400">{label}</span>
        </div>
      ))}
    </div>
  );
}
