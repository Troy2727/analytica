import Link from "next/link";

/**
 * The landing page's main call to action: the brand gradient with a beam of light
 * running around its border, and a glow on hover.
 */
export default function GlowButton({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="group relative inline-flex overflow-hidden rounded-xl p-[2px] shadow-lg shadow-blue-900/30 transition hover:-translate-y-0.5 hover:shadow-[0_0_32px_rgba(52,211,153,0.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
    >
      {/* A faint brand-coloured ring with one bright beam in it, spinning behind the button's face */}
      <span
        aria-hidden
        className="absolute left-1/2 top-1/2 aspect-square w-[200%] -translate-x-1/2 -translate-y-1/2 bg-[conic-gradient(from_0deg,rgba(96,165,250,0.35)_0deg,rgba(52,211,153,0.35)_180deg,rgba(96,165,250,0.35)_220deg,#67e8f9_290deg,#ffffff_320deg,#34d399_345deg,rgba(96,165,250,0.35)_360deg)] motion-safe:animate-[spin_3.5s_linear_infinite]"
      />
      <span className="relative inline-flex flex-1 items-center justify-center gap-2 rounded-[10px] bg-gradient-to-r from-blue-400 to-emerald-400 px-8 py-4 font-medium text-white">
        {children}
      </span>
    </Link>
  );
}
