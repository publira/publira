import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  cacheHandler: import.meta.resolve("@publira/next-cache-handlers/incremental"),
  cacheHandlers: {
    default: import.meta.resolve("@publira/next-cache-handlers/use-cache"),
    remote: import.meta.resolve("@publira/next-cache-handlers/use-cache"),
  },
  cacheMaxMemorySize: 0,
  experimental: {
    // `assertSameOrigin()` terminates rejected Server Actions with Next's 403.
    authInterrupts: true,
    // Unmatched URLs skip normal layout rendering.
    globalNotFound: true,
    turbopackGc: true,
    turbopackRustReactCompiler: true,
    // Retries Next-managed navigation, prefetch, and Server Actions; not direct client requests.
    useOffline: true,
  },
  // Sent with every response the console gives, the ones `proxy.ts` answers
  // itself included. No page of a console is meant to be shown inside another
  // page, whatever host that page is on. A link out of a console names neither
  // the page nor the console's origin, so the token in the URL of a page a
  // mail links to stays on this host.
  headers: () => [
    {
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
      source: "/:path*",
    },
    // Keeps the browser to HTTPS for the host. The edge terminates TLS and
    // reaches this app over plain HTTP, so the scheme the browser used is the
    // `X-Forwarded-Proto` the edge sets on every request. includeSubDomains is
    // left off: a tenant's domain can have names that no install of Publira
    // serves.
    {
      has: [{ key: "x-forwarded-proto", type: "header", value: "https" }],
      headers: [
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
      ],
      source: "/:path*",
    },
  ],
  images: {
    // The console renders no `next/image`, so `/_next/image` answers 404 here
    // as it does on the consoles whose loader is custom.
    unoptimized: true,
  },
  logging: {
    fetches: {
      fullUrl: true,
    },
  },
  output: "standalone",
  // `images` keeps `/_next/image` from reaching Next.js's image optimizer, so
  // the standalone output leaves out sharp, the encoder it would load.
  // Turbopack joins each pattern onto this directory and matches the absolute
  // path. pnpm keeps sharp and its `@img/*` binaries under `.pnpm/` at the
  // workspace root, and the links to sharp from `next` and from the root
  // `node_modules` would be left dangling, so they go as well.
  outputFileTracingExcludes: {
    "*": [
      "../../node_modules/**/sharp",
      "../../node_modules/.pnpm/sharp@*/**",
      "../../node_modules/.pnpm/@img+*/**",
    ],
  },
  partialPrefetching: true,
  reactCompiler: true,
};

export default nextConfig;
