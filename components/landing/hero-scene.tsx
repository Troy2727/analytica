import { Activity, BellRing, Bug, Globe, HeartPulse } from "lucide-react";

const FLOOR = "min(92vw, 760px)";
const BAR_COUNT = 48;

/** Bar heights (px on a 760px floor) shaped like a day of traffic: quiet at night, busy midday and evening. Decorative. */
const BARS = Array.from({ length: BAR_COUNT }, (_, i) => {
  const t = i / BAR_COUNT;
  const bump = (centre: number, width: number) => Math.exp(-(((t - centre) / width) ** 2));
  return { angle: t * 360, height: 14 + 70 * bump(0.3, 0.08) + 85 * bump(0.72, 0.1) + ((i * 37) % 11) };
});

/** Concentric rings on the floor, outermost first. `size` is a share of the floor's width. */
const RINGS = [
  { size: 100, className: "border border-slate-700/30" },
  { size: 90, className: "border border-dashed border-slate-600/40 motion-safe:animate-[spin_70s_linear_infinite]" },
  { size: 75, className: "border-[10px] border-slate-900 bg-[repeating-conic-gradient(rgba(148,163,184,0.18)_0deg_1deg,transparent_1deg_6deg)] shadow-[inset_0_0_24px_rgba(0,0,0,0.85)]" },
  { size: 60, className: "border-2 border-blue-400/25 shadow-[0_0_18px_rgba(96,165,250,0.25)] motion-safe:animate-[spin_45s_linear_infinite_reverse]" },
  { size: 45, className: "border-4 border-slate-800/80" },
  { size: 28, className: "border border-emerald-400/30 motion-safe:animate-[spin_25s_linear_infinite]" },
];

const MINI_BARS = [40, 60, 30, 80, 100, 50, 45];

/** Floating label shells. Phones get small chips in the scene's corners; wider screens get the full cards and pills. */
const card =
  "absolute z-20 rounded-xl border border-white/10 bg-slate-950/60 p-2 shadow-xl shadow-black/50 backdrop-blur-md motion-safe:animate-float sm:w-52 sm:p-3";
const pill =
  "absolute z-20 flex items-center gap-1.5 rounded-full border border-white/10 bg-black/50 px-3 py-1.5 shadow-lg backdrop-blur-md motion-safe:animate-float sm:gap-2 sm:px-4 sm:py-2";

function FeatureCard({ icon: Icon, title, text, tint }: { icon: typeof Activity; title: string; text: string; tint: string }) {
  return (
    <div className="flex items-center gap-2 sm:gap-3">
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/20 bg-gradient-to-tr sm:h-9 sm:w-9 ${tint}`}>
        <Icon className="h-3 w-3 text-white sm:h-4 sm:w-4" />
      </span>
      <div>
        <p className="text-xs font-semibold tracking-tight text-white sm:text-sm">{title}</p>
        <p className="hidden text-xs text-slate-400 sm:block">{text}</p>
      </div>
    </div>
  );
}

/**
 * Decorative 3D data floor with a globe at its centre, shown between the hero text and the dashboard screenshot.
 * The ring of bars turns slowly and each bar keeps rising and falling like live traffic.
 */
export default function HeroScene() {
  return (
    <div
      aria-hidden
      className="relative mx-auto flex h-[280px] w-full max-w-[1200px] items-center justify-center overflow-hidden sm:h-[480px]"
      style={{ perspective: "1200px" }}
    >
      {/* Glows are radial gradients, not filter: blur(), which is slow on iPhones */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_60%,rgba(59,130,246,0.14),transparent_60%),radial-gradient(circle_at_50%_50%,rgba(16,185,129,0.08),transparent_35%)]" />

      {/* The floor, tilted back: rings plus a circle of standing bars */}
      <div
        className="absolute flex aspect-square items-center justify-center [transform-style:preserve-3d]"
        style={{ width: FLOOR, transform: "rotateX(65deg)" }}
      >
        {RINGS.map(({ size, className }) => (
          <div key={size} className={`absolute rounded-full ${className}`} style={{ width: `${size}%`, height: `${size}%` }} />
        ))}

        <div className="absolute inset-0 [transform-style:preserve-3d] motion-safe:animate-[spin_60s_linear_infinite]">
          {BARS.map(({ angle, height }, i) => (
            <div
              key={angle}
              className="absolute left-1/2 top-1/2 w-1.5 origin-bottom md:w-2"
              style={{
                // Sized for a 760px floor and scaled with it, so phones get shorter bars
                height: `calc(${FLOOR} * ${(height / 760).toFixed(4)})`,
                transform: `translate(-50%, -100%) rotateZ(${angle}deg) translateY(calc(${FLOOR} * -0.28)) rotateX(-90deg)`,
              }}
            >
              <div
                className={`h-full w-full origin-bottom rounded-t-sm opacity-90 motion-safe:animate-bar-live ${
                  angle < 180 ? "bg-blue-400 shadow-[0_0_10px_rgba(96,165,250,0.6)]" : "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.6)]"
                }`}
                // Rise once in turn, then pulse at slightly different speeds so the ring never moves in lockstep
                style={{ animationDelay: `${300 + i * 20}ms, ${1800 + i * 20}ms`, animationDuration: `1.5s, ${1.4 + ((i * 7) % 10) / 10}s` }}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Globe at the centre */}
      <div className="absolute z-10 flex aspect-square w-[28vw] max-w-[180px] items-center justify-center overflow-hidden rounded-full border border-cyan-300/40 bg-[radial-gradient(circle_at_32%_28%,rgba(34,211,238,0.45),transparent_55%),linear-gradient(145deg,#0b1d3a,#030a16)] shadow-[0_0_48px_rgba(34,211,238,0.35),inset_0_0_28px_rgba(255,255,255,0.18)] sm:w-[16vw]">
        <div className="absolute inset-0 bg-[linear-gradient(rgba(34,211,238,0.45)_1px,transparent_1px),linear-gradient(90deg,rgba(34,211,238,0.45)_1px,transparent_1px)] bg-[length:14px_14px] bg-center opacity-20" />
        <Globe className="absolute h-[90%] w-[90%] text-cyan-300/20" strokeWidth={1} />
        <div className="relative flex h-12 w-20 items-end gap-[3px] pb-2">
          {MINI_BARS.map((h, i) => (
            <div
              key={i}
              className="w-full origin-bottom rounded-t-sm bg-gradient-to-t from-blue-400 to-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)] motion-safe:animate-bar-pulse"
              style={{ height: `${h}%`, animationDelay: `${-i * 0.3}s` }}
            />
          ))}
        </div>
      </div>

      {/* Real Analytica features, no made-up numbers. Corners on phones and tablets; beside the floor on wide screens. */}
      <div className={`${card} left-[3%] top-[3%] sm:left-[4%] sm:top-[8%] md:left-[14%]`}>
        <FeatureCard icon={Activity} title="Live visitors" text="Page views as they happen" tint="from-blue-500 to-cyan-400" />
      </div>
      <div className={`${card} right-[3%] top-[3%] sm:right-[4%] sm:top-[14%] md:right-[14%]`} style={{ animationDelay: "-1.5s" }}>
        <FeatureCard icon={BellRing} title="Discord alerts" text="Events the moment they fire" tint="from-emerald-500 to-teal-400" />
      </div>
      <div className={`${pill} bottom-[16%] left-[3%] sm:bottom-[8%] lg:bottom-[30%] lg:left-[2%] xl:left-[6%]`} style={{ animationDelay: "-2s" }}>
        <HeartPulse className="h-3.5 w-3.5 text-emerald-400 sm:h-4 sm:w-4" />
        <span className="text-xs font-semibold tracking-tight text-slate-200">Uptime checks</span>
      </div>
      <div className={`${pill} bottom-[16%] right-[3%] sm:bottom-[8%] lg:bottom-[36%] lg:right-[2%] xl:right-[6%]`} style={{ animationDelay: "-0.5s" }}>
        <Bug className="h-3.5 w-3.5 text-blue-400 sm:h-4 sm:w-4" />
        <span className="text-xs font-semibold tracking-tight text-slate-200">Error tracking</span>
      </div>
    </div>
  );
}
