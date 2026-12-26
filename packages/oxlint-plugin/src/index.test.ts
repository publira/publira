import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";

import { designTokens } from "./design-tokens.ts";
import { dynamicSegmentName } from "./dynamic-segment-name.ts";
import { layoutName } from "./layout-name.ts";
import { noInstantFalse } from "./no-instant-false.ts";
import { noJsxSvg } from "./no-jsx-svg.ts";
import { noPrivateCacheProfile } from "./no-private-cache-profile.ts";
import { noThrowInUseCache } from "./no-throw-in-use-cache.ts";

RuleTester.describe = describe;

RuleTester.it = it;

// Without `eslintCompat`, an expected `column` is zero-based.
const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
});

const SVG = '<svg viewBox="0 0 24 24"><path d="M0 0h24v24H0z" /></svg>';

describe("the publira oxlint plugin", () => {
  tester.run("no-jsx-svg", noJsxSvg, {
    invalid: [
      {
        code: `export const Badge = () => (\n  ${SVG}\n);`,
        errors: [{ line: 2, messageId: "svg" }],
      },
      {
        code: `export const Mark = () => <span>${SVG}</span>;`,
        errors: [{ messageId: "svg" }],
      },
    ],
    valid: [
      // Markup inside a string or a comment is not an element.
      `const allowed = '${SVG}';`,
      `// ${SVG}\nexport const Empty = () => null;`,
      // A component that happens to be named after the element is not one.
      "export const Logo = () => <Svg.Root />;",
    ],
  });

  tester.run("design-tokens", designTokens, {
    invalid: [
      {
        code: '<div className="rounded-2xl border shadow-sm" />;',
        errors: [
          { column: 16, data: { match: "rounded-2xl" }, messageId: "radius" },
          { column: 35, data: { match: "shadow-sm" }, messageId: "shadow" },
        ],
      },
      {
        code: '<div className="rounded-[1.75rem]" />;',
        errors: [{ data: { match: "rounded-[1.75rem]" }, messageId: "radius" }],
      },
      ...[
        "rounded",
        "rounded-sm",
        "rounded-md",
        "rounded-xl",
        "rounded-t-surface",
        "rounded-control-lg",
      ].map((match) => ({
        code: `<div className="border ${match} p-4" />;`,
        errors: [{ column: 23, data: { match }, messageId: "radius" }],
      })),
      ...[
        "shadow",
        "shadow-2xs",
        "shadow-xs",
        "shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]",
        "shadow-black/50",
        "drop-shadow-lg",
        "inset-shadow-sm",
        "text-shadow-md",
      ].map((match) => ({
        code: `<div className="border ${match}" />;`,
        errors: [{ column: 23, data: { match }, messageId: "shadow" }],
      })),
      ...["tracking-tight", "tracking-wider", "-tracking-[0.1em]"].map(
        (match) => ({
          code: `<h2 className="text-xl ${match}">Title</h2>;`,
          errors: [{ column: 23, data: { match }, messageId: "tracking" }],
        })
      ),
      {
        // A variant in front of a class does not change what it sets.
        code: '<div className="hover:shadow-md [&_h1]:tracking-tight md:rounded" />;',
        errors: [
          { data: { match: "shadow-md" }, messageId: "shadow" },
          { data: { match: "tracking-tight" }, messageId: "tracking" },
          { data: { match: "rounded" }, messageId: "radius" },
        ],
      },
      {
        // A class put together from a size names none of the radii.
        code: `const box = \`rounded-\${size} border\`;`,
        errors: [{ data: { match: "rounded-" }, messageId: "radius" }],
      },
      {
        code: '<p className="text-xs tracking-[0.2em] uppercase">Label</p>;',
        errors: [
          {
            column: 22,
            data: { match: "tracking-[0.2em]" },
            messageId: "tracking",
          },
          { column: 39, data: { match: "uppercase" }, messageId: "eyebrow" },
        ],
      },
      {
        // A class kept in a template literal or a constant is still a class.
        code: `const eyebrow = \`text-xs \${size} uppercase\`;`,
        errors: [
          { column: 33, data: { match: "uppercase" }, messageId: "eyebrow" },
        ],
      },
      {
        code: '<p className="font-mono text-xs">{id}</p>;',
        errors: [{ data: { match: "font-mono" }, messageId: "monospace" }],
      },
      {
        code: '<Table.Cell className="font-mono">{id}</Table.Cell>;',
        errors: [{ messageId: "monospace" }],
      },
      {
        // Written away from any element, nothing says the text is code.
        code: 'const mono = "font-mono";',
        errors: [{ messageId: "monospace" }],
      },
      {
        // Inside a `<pre>`, but on the `<span>`: the element the class is
        // written on is the one that decides.
        code: '<pre><span className="font-mono">{body}</span></pre>;',
        errors: [{ messageId: "monospace" }],
      },
      {
        code: '<div className="space-y-2">\n  <p className="uppercase">A</p>\n</div>;',
        errors: [{ column: 16, line: 2, messageId: "eyebrow" }],
      },
    ],
    valid: [
      '<div className="rounded-control rounded-surface shadow-floating" />;',
      '<div className="rounded-full md:rounded-none hover:shadow-none" />;',
      '<div className="rounded-control! data-open:shadow-floating!" />;',
      // The property a transition runs on is not a shadow, nor is a theme
      // variable a class, nor a module path.
      '<div className="transition-shadow duration-state" />;',
      '<div style={{ boxShadow: "var(--shadow-floating)" }} />;',
      'import { box } from "./rounded-box";',
      // The face is what makes source readable, so the element decides: it is
      // allowed where the element says the text is code, however the class
      // reaches it.
      '<code className="font-mono">{id}</code>;',
      '<pre className="overflow-x-auto font-mono">{body}</pre>;',
      '<pre className={cn("font-mono", className)}>{body}</pre>;',
      `<code className={\`font-mono \${size}\`}>{body}</code>;`,
      // A comment that mentions a class does not use it.
      "// The store answers in uppercase, with rounded-[ and font-mono.\nexport {};",
      // A pattern is not a class either.
      "const upper = /uppercase/u;",
    ],
  });

  tester.run("no-throw-in-use-cache", noThrowInUseCache, {
    invalid: [
      ...["use cache", "use cache: private", "use cache: remote"].map(
        (directive) => ({
          code: `const read = async () => { "${directive}"; throw new Error("x"); };`,
          errors: [{ messageId: "throw" }],
        })
      ),
      {
        code: `import { notFound, unstable_rethrow as rethrow } from "next/navigation";
const read = async () => {
  "use cache";
  try { return await load() ?? notFound(); } catch (error) { rethrow(error); }
};`,
        errors: [
          { data: { name: "notFound" }, messageId: "call" },
          { data: { name: "rethrow" }, messageId: "call" },
        ],
      },
      {
        code: `import { rethrowUnclassifiedRpcError } from "@publira/api-client/errors";
const read = async () => { "use cache"; rethrowUnclassifiedRpcError(cause); };`,
        errors: [{ messageId: "call" }],
      },
    ],
    valid: [
      `const read = async () => { "use cache"; return cachedReadFailure("x"); };`,
      `const read = async () => { "use server"; throw new Error("x"); };`,
      // The cached function catches what its own helper throws.
      `const read = async () => {
  "use cache";
  const load = () => { throw new Error("x"); };
  try { return load(); } catch { return cachedReadFailure("x"); }
};`,
      // The caller, outside the cache scope, is where a throw belongs.
      `import { notFound } from "next/navigation";
const read = async () => { "use cache"; return null; };
const page = async () => { if (!(await read())) { notFound(); } };`,
      // Not the function `next/navigation` exports.
      `import { redirect } from "./redirect";
const read = async () => { "use cache"; return redirect("/"); };`,
    ],
  });

  tester.run("no-private-cache-profile", noPrivateCacheProfile, {
    invalid: [
      {
        code: `const read = async () => { "use cache: private"; cacheLife("minutes"); };`,
        errors: [{ messageId: "profile" }],
      },
    ],
    valid: [
      `const read = async () => { "use cache: private"; cacheLife({ stale: 60 }); };`,
      `const read = async () => { "use cache: private"; cacheLife(PRIVATE_READ_CACHE_LIFE); };`,
      `const read = async () => { "use cache"; cacheLife("minutes"); };`,
    ],
  });

  tester.run("no-instant-false", noInstantFalse, {
    invalid: [
      {
        code: "export const instant = false;",
        errors: [{ messageId: "instant" }],
      },
    ],
    valid: [
      "export const instant = true;",
      "const instant = false;",
      "export const dynamicParams = false;",
    ],
  });

  tester.run("layout-name", layoutName, {
    invalid: [
      {
        code: "const TenantLayout = () => null; export default TenantLayout;",
        errors: [{ data: { expected: "SiteLayout" }, messageId: "name" }],
        filename: "/repo/apps/web/app/[tenant_id]/[locale]/(site)/layout.tsx",
      },
      {
        code: "export default function Layout() { return null; }",
        errors: [{ data: { expected: "RootLayout" }, messageId: "name" }],
        filename: "/repo/apps/web/app/[locale]/layout.tsx",
      },
      {
        code: "export default () => null;",
        errors: [
          { data: { expected: "CampaignBannersLayout" }, messageId: "name" },
        ],
        filename: "/repo/apps/web/app/[locale]/campaign-banners/layout.tsx",
      },
    ],
    valid: [
      {
        code: "const RootLayout = () => null; export default RootLayout;",
        filename: "/repo/apps/web/app/layout.tsx",
      },
      {
        code: "export default async function SettingsLayout() { return null; }",
        filename: "/repo/apps/web/app/[locale]/(site)/settings/layout.tsx",
      },
      {
        code: "const EntryLayout = () => null; export default EntryLayout;",
        filename: "/repo/apps/web/app/[locale]/series/[series_id]/layout.tsx",
      },
      {
        code: "const Page = () => null; export default Page;",
        filename: "/repo/apps/web/app/[locale]/(site)/page.tsx",
      },
      {
        code: "const Frame = () => null; export default Frame;",
        filename: "/repo/apps/web/app/(site)/_components/site-layout.tsx",
      },
      {
        code: "const Frame = () => null; export default Frame;",
        filename: "/repo/packages/layouts/src/layout.tsx",
      },
    ],
  });

  tester.run("dynamic-segment-name", dynamicSegmentName, {
    invalid: [
      {
        code: "export default null;",
        errors: [
          {
            data: { resource: "creator", segment: "[creator_public_id]" },
            messageId: "segment",
          },
        ],
        filename: "/repo/apps/web/app/creators/[creator_public_id]/page.tsx",
      },
    ],
    valid: [
      {
        code: "export default null;",
        filename: "/repo/apps/web/app/creators/[creator_id]/page.tsx",
      },
      {
        // The page beside it reports the directory.
        code: "export default null;",
        filename: "/repo/apps/web/app/[creator_public_id]/_lib/read.ts",
      },
    ],
  });
});
