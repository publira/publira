import { LOCALE_LANG_SCRIPT } from "@publira/i18n";
import { contentSecurityPolicy } from "@publira/utils/content-security-policy";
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
    // Keep prerendered shells usable under the script policy without a nonce.
    externalBrowserRuntime: true,
    globalNotFound: true,
    turbopackRustReactCompiler: true,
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
        {
          key: "Content-Security-Policy",
          value: contentSecurityPolicy({ inlineScripts: [LOCALE_LANG_SCRIPT] }),
        },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "X-Content-Type-Options", value: "nosniff" },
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
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"] },
    },
  },
};

export default nextConfig;
