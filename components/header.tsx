"use client";

import { Github, Menu, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { GradientText } from "@/components/gradient-text";
import { Button } from "@/components/ui/button";
import UserMenu from "@/components/user-menu";
import useUser from "@/hooks/useUser";

/** Jump links to the landing page's sections */
const SECTIONS = [
  { href: "#features", label: "Features" },
  { href: "#alerts", label: "Alerts" },
  { href: "#setup", label: "Setup" },
  { href: "#faq", label: "FAQ" },
  { href: "https://github.com/Troy2727/analytica#readme", label: "Docs" },
];

/**
 * Floating glass top bar: logo, section links on the landing page, then the account menu or a sign-in button.
 * On phones the section links sit behind a menu button that opens a panel under the bar.
 */
export default function Header() {
  const { user, loading } = useUser();
  const onLanding = usePathname() === "/";
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 px-4 pt-4 sm:px-6">
      <nav className="relative mx-auto flex h-16 max-w-7xl items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-4 shadow-lg shadow-black/20 ring-1 ring-white/5 backdrop-blur-xl sm:px-6">
        <Link href="/" className="flex items-center gap-4">
          <Image src="/logo.svg" alt="Analytica logo" width={32} height={32} />
          <GradientText className="font-display text-xl font-semibold tracking-tight md:text-2xl">Analytica</GradientText>
        </Link>
        {onLanding && (
          <div className="hidden items-center gap-1 md:flex">
            {SECTIONS.map(({ href, label }) => (
              <Link
                key={label}
                href={href}
                className="rounded-lg px-3 py-2 text-sm text-slate-300 transition-colors hover:bg-white/5 hover:text-white"
              >
                {label}
              </Link>
            ))}
            <Link
              href="https://github.com/Troy2727/analytica"
              aria-label="Analytica on GitHub"
              className="ml-1 rounded-lg p-2 text-slate-300 transition-colors hover:bg-white/5 hover:text-white"
            >
              <Github className="h-5 w-5" />
            </Link>
          </div>
        )}
        <div className="flex items-center gap-2">
          {onLanding && (
            <button
              type="button"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              className="rounded-lg p-2 text-slate-200 transition-colors hover:bg-white/10 md:hidden"
            >
              {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          )}
          {!loading &&
            (user ? (
              <UserMenu user={user} />
            ) : (
              <Button
                asChild
                className="rounded-lg bg-gradient-to-r from-blue-400 to-emerald-400 text-white shadow-lg shadow-blue-900/30 transition hover:-translate-y-0.5"
              >
                <Link href="/sign-in">Sign In</Link>
              </Button>
            ))}
        </div>

        {onLanding && menuOpen && (
          <div className="absolute inset-x-0 top-full mt-2 flex flex-col gap-1 rounded-2xl border border-white/10 bg-slate-950/90 p-2 shadow-xl shadow-black/40 backdrop-blur-xl md:hidden">
            {SECTIONS.map(({ href, label }) => (
              <Link
                key={label}
                href={href}
                onClick={() => setMenuOpen(false)}
                className="rounded-xl px-4 py-3 text-base text-slate-200 transition-colors hover:bg-white/5 hover:text-white"
              >
                {label}
              </Link>
            ))}
            <Link
              href="https://github.com/Troy2727/analytica"
              onClick={() => setMenuOpen(false)}
              className="flex items-center gap-2 rounded-xl px-4 py-3 text-base text-slate-200 transition-colors hover:bg-white/5 hover:text-white"
            >
              <Github className="h-5 w-5" /> GitHub
            </Link>
          </div>
        )}
      </nav>
    </header>
  );
}
