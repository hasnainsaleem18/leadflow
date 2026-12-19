/** Response headers for framing. Only the hosted form may be shown inside another site's page;
 * every other page (sign-in, dashboard, settings) refuses, which blocks clickjacking. */
export interface HeaderRule {
  source: string;
  headers: Array<{ key: string; value: string }>;
}

export const FRAMEABLE_PREFIX = "/f/";

export const framingHeaders: HeaderRule[] = [
  {
    // Everything except /f/... and the loader script, which is not a page.
    source: "/:path((?!f/|embed\\.js$).*)",
    headers: [
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "X-Frame-Options", value: "DENY" },
    ],
  },
  {
    source: "/f/:key",
    headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }],
  },
  {
    // The loader changes rarely and is small; a short cache lets fixes reach sites within the hour.
    source: "/embed.js",
    headers: [
      { key: "Cache-Control", value: "public, max-age=3600" },
      { key: "X-Content-Type-Options", value: "nosniff" },
    ],
  },
];
