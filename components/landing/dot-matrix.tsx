/** 5×7 dot patterns: one string per row, "1" = lit. */
const GLYPHS: Record<string, string[]> = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  ",": ["0", "0", "0", "0", "0", "1", "1"],
};

/** Lit-dot colours from left to right: the brand's blue→emerald gradient. */
const LIT = [
  "bg-blue-400 shadow-[0_0_6px_rgba(96,165,250,0.8)]",
  "bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.8)]",
  "bg-cyan-300 shadow-[0_0_6px_rgba(103,232,249,0.8)]",
  "bg-teal-300 shadow-[0_0_6px_rgba(94,234,212,0.8)]",
  "bg-emerald-300 shadow-[0_0_6px_rgba(110,231,183,0.8)]",
];

/** A number drawn as glowing LED dots, like a stadium scoreboard. */
export default function DotNumber({ value }: { value: number }) {
  const chars = value.toLocaleString("en-US").split("");
  const litFor = (i: number) => LIT[Math.round((i / Math.max(chars.length - 1, 1)) * (LIT.length - 1))];
  return (
    <div role="img" aria-label={value.toLocaleString("en-US")} className="flex gap-[clamp(6px,1vw,14px)]">
      {chars.map((ch, i) => {
        const rows = GLYPHS[ch] ?? GLYPHS["0"];
        return (
          <div
            key={i}
            className="grid gap-[clamp(2px,0.25vw,4px)]"
            style={{ gridTemplateColumns: `repeat(${rows[0].length}, minmax(0, 1fr))` }}
          >
            {rows.flatMap((row, r) =>
              row.split("").map((bit, c) => (
                <span
                  key={`${r}-${c}`}
                  className={`size-[clamp(6px,0.75vw,11px)] rounded-full transition-colors duration-300 ${
                    bit === "1" ? litFor(i) : "bg-white/[0.06]"
                  }`}
                />
              )),
            )}
          </div>
        );
      })}
    </div>
  );
}
