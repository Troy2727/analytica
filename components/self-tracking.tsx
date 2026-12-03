"use client";

import { Analytics } from "@vercel/analytics/react";
import { usePathname } from "next/navigation";
import Script from "next/script";

const SITE_URL = "https://analytica-phi.vercel.app";

/**
 * Analytica tracks its own site with the same script customers install, plus
 * Vercel Analytics. Neither runs on share links or status pages, whose URLs carry a secret token.
 */
const SECRET_PATH = /^\/(share|status)\//;

export default function SelfTracking() {
  const pathname = usePathname();
  // A bad token renders not-found, where usePathname() no longer reports the
  // token URL, so the browser's own location is checked too.
  const browserPath = typeof window === "undefined" ? "" : window.location.pathname;
  if (SECRET_PATH.test(pathname) || SECRET_PATH.test(browserPath)) return null;
  return (
    <>
      <Analytics beforeSend={(event) => (/\/(share|status)\//.test(event.url) ? null : event)} />
      <Script defer data-domain="analytica-phi.vercel.app" src={`${SITE_URL}/tracking-script.js`} />
    </>
  );
}
