import type { NextConfig } from "next";

// Share links carry a secret token: keep them out of search engines, shared
// caches and Referer headers.
const SHARE_HEADERS = [
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Cache-Control", value: "private, no-store, max-age=0" },
  { key: "Referrer-Policy", value: "no-referrer" },
];

const config: NextConfig = {
  // Country flags on the Visitor Locations card are loaded from flagcdn.com.
  images: { remotePatterns: [{ protocol: "https", hostname: "flagcdn.com" }] },
  async headers() {
    return [
      { source: "/share/:path*", headers: SHARE_HEADERS },
      { source: "/api/share/:path*", headers: SHARE_HEADERS },
      // Status pages too: anyone may hold the link, but only the owner hands it out.
      { source: "/status/:path*", headers: SHARE_HEADERS },
      // Report unsubscribe links carry a token in the same way.
      { source: "/reports/:path*", headers: SHARE_HEADERS },
      { source: "/api/reports/unsubscribe/:path*", headers: SHARE_HEADERS },
      // The Audience map asset; its filename carries the version, so it never changes in place.
      { source: "/geo/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default config;
