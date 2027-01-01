import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";

import { designTokens } from "./design-tokens.ts";
import { dynamicSegmentName } from "./dynamic-segment-name.ts";
import { englishTestLabel } from "./english-test-label.ts";
import { envName } from "./env-name.ts";
import { layoutName } from "./layout-name.ts";
import { literalMessageKey } from "./literal-message-key.ts";
import { noDerivedRpcMessage } from "./no-derived-rpc-message.ts";
import { noInstantFalse } from "./no-instant-false.ts";
import { noJsxSvg } from "./no-jsx-svg.ts";
import { noMessageAccessorParameter } from "./no-message-accessor-parameter.ts";
import { noNativeDrag } from "./no-native-drag.ts";
import { noPackageInternals } from "./no-package-internals.ts";
import { noPrivateCacheProfile } from "./no-private-cache-profile.ts";
import { noTemplateImport } from "./no-template-import.ts";
import { noThrowInUseCache } from "./no-throw-in-use-cache.ts";
import { stableImportName } from "./stable-import-name.ts";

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

  tester.run("env-name", envName, {
    invalid: [
      {
        code: 'const base = process.env.BASE_REF ?? "main";',
        errors: [{ data: { name: "BASE_REF" }, messageId: "name" }],
      },
      {
        code: 'const url = process.env["REDIS_URL"];',
        errors: [{ data: { name: "REDIS_URL" }, messageId: "name" }],
      },
      {
        code: "const { AUTH_SECRET, PUBLIRA_DB_URL } = process.env;",
        errors: [{ data: { name: "AUTH_SECRET" }, messageId: "name" }],
      },
    ],
    valid: [
      "const url = process.env.PUBLIRA_GRPC_URL;",
      "const isCi = process.env.CI || process.env.GITHUB_ACTIONS;",
      "const { NODE_ENV } = process.env;",
      "const value = process.env[name];",
      "const value = settings.env.BASE_REF;",
    ],
  });

  tester.run("no-package-internals", noPackageInternals, {
    invalid: [
      'import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";',
      'export { x } from "@base-ui/react/dist/x";',
      'export * from "lib/dist/x";',
      'const x = await import("lib/dist/x");',
      'type X = import("lib/dist/x").X;',
    ].map((code) => ({ code, errors: [{ messageId: "internal" }] })),
    valid: [
      'import { notFound } from "next/navigation";',
      'import { x } from "./dist/x";',
      'import { x } from "../../dist/x";',
      'import { x } from "#lib/dist/x";',
      'import distance from "lib/distance/x";',
    ],
  });

  tester.run("stable-import-name", stableImportName, {
    invalid: [
      {
        code: 'import { unstable_rethrow } from "next/navigation";',
        errors: [
          {
            data: { name: "unstable_rethrow", stable: "rethrow" },
            messageId: "unstable",
          },
        ],
      },
    ],
    valid: [
      'import { unstable_rethrow as rethrow } from "next/navigation";',
      'import { notFound } from "next/navigation";',
    ],
  });

  tester.run("no-derived-rpc-message", noDerivedRpcMessage, {
    invalid: [
      `type Raw = Awaited<ReturnType<PlatformApiClient["tenants"]["listTenants"]>>["tenants"][number];`,
      `type Raw = Awaited<ReturnType<typeof apiClient.tenants.listTenants>>["tenants"];`,
      `type Raw = Awaited<ReturnType<(typeof apiClient.tenants)["listTenants"]>>["tenants"];`,
    ].map((code) => ({ code, errors: [{ messageId: "derived" }] })),
    valid: [
      'type Raw = Pick<Tenant, "domain" | "name">;',
      "type Response = Awaited<ReturnType<typeof apiClient.tenants.listTenants>>;",
      'type Row = Awaited<ReturnType<typeof listTenants>>["tenants"];',
    ],
  });

  tester.run("no-template-import", noTemplateImport, {
    invalid: [
      {
        code: `const load = (locale) => import(\`./locales/\${locale}.json\`);`,
        errors: [{ messageId: "template" }],
      },
    ],
    valid: [
      'const load = () => import("./locales/en.json");',
      "const load = () => import(`./locales/en.json`);",
    ],
  });

  tester.run("no-native-drag", noNativeDrag, {
    invalid: [
      {
        code: "<li draggable onDragStart={start} />;",
        errors: [
          { data: { name: "draggable" }, messageId: "drag" },
          { data: { name: "onDragStart" }, messageId: "drag" },
        ],
      },
      {
        code: "<li draggable={canMove} />;",
        errors: [{ messageId: "drag" }],
      },
    ],
    valid: [
      "<img draggable={false} />;",
      "<div onDragOver={over} onDrop={drop} />;",
    ],
  });

  tester.run("english-test-label", englishTestLabel, {
    invalid: [
      'describe("検索", () => {});',
      'it("保存できる", () => {});',
      'test.describe("설정", () => {});',
      'it.each([1, 2])("%iページ", () => {});',
      `test(\`\${name}を保存\`, () => {});`,
    ].map((code) => ({ code, errors: [{ messageId: "label" }] })),
    valid: [
      'it("trims full-width spaces", () => { expect(trim("　検索")).toBe("検索"); });',
      'const label = translate("検索");',
      'pattern.test("検索");',
    ],
  });

  tester.run("literal-message-key", literalMessageKey, {
    invalid: [
      "<Message message={label} />;",
      '<Message message={token ? "a.b" : "a.c"} />;',
      "<ClientMessage message={LABELS[status]} />;",
      `<ClientMessage message={\`a.\${status}\`} />;`,
      "t(refusal.message);",
      't(open ? "a.b" : "a.c");',
      `t(\`a.\${status}\`, { count });`,
    ].map((code) => ({ code, errors: [{ messageId: "key" }] })),
    valid: [
      '<Message message="a.b" />;',
      '<ClientMessage message={"a.b"} values={{ name }} />;',
      't("a.b", { count });',
      'const message = open ? t("a.b") : t("a.c");',
      "matcher.t(name);",
      // Not a component that takes a catalog key.
      "<FormMessage message={text} />;",
    ],
  });

  tester.run("no-message-accessor-parameter", noMessageAccessorParameter, {
    invalid: [
      // Typed as the accessor, or as an app's alias of it.
      'const label = (t: MessageAccessor<Messages>) => t("a.b");',
      "function label(kind: Kind, t: AdminMessageAccessor) {}",
      "const label = (t?: AdminMessageAccessor | null) => null;",
      "const label = (translate: AdminMessageAccessor) => null;",
      "const label = (t: Intl.MessageAccessor) => null;",
      "const label = ({ locale }: { locale: Locale; t: AdminMessageAccessor }) => null;",
      "class Labels { constructor(private t: AdminMessageAccessor) {} }",
      `import type { AdminMessageAccessor as Copy } from "#lib/messages";
      const label = (copy: Copy) => null;`,
      `type Translate = AdminMessageAccessor;
      const label = (translate: Translate) => null;`,
      // Typed as what the functions that resolve it answer.
      "const label = (t: Awaited<ReturnType<typeof getMessages>>) => null;",
      "const label = (t: Awaited<ReturnType<typeof getMessagesFor>>) => null;",
      "const label = (t: ReturnType<typeof useClientMessages>) => null;",
      "const label = (messages: ReturnType<typeof getMessages>) => null;",
      // A prop, taken apart or not.
      `interface PriceProps { t: StorefrontMessageAccessor }
      const Price = ({ t }: PriceProps) => null;`,
      `interface PriceProps { t: StorefrontMessageAccessor }
      const Price = (props: Readonly<PriceProps>) => null;`,
      `interface PriceProps { t: StorefrontMessageAccessor }
      interface SaleProps extends PriceProps { until: string }
      const Sale = (props: SaleProps) => null;`,
      `import type { PriceProps } from "./price";
      const Price = ({ t }: PriceProps) => <p title={t("a.b")} />;`,
      `import type { PriceProps } from "./price";
      const Price = ({ t: translate }: PriceProps) => translate("a.b");`,
      `interface PriceProps { t: StorefrontMessageAccessor }
      const label = (translate: PriceProps["t"]) => null;`,
      `const label = (props: { "t": AdminMessageAccessor }) => null;`,
      `import type { PriceProps } from "./price";
      const Price = ({ "t": translate }: PriceProps) => translate("a.b");`,
      "const label = <T extends AdminMessageAccessor>(translate: T) => null;",
      `const outer = () => {
        interface PriceProps { t: StorefrontMessageAccessor }
        return (props: PriceProps) => null;
      };`,
      `type Box<T> = { value: T };
      const label = (box: Box<AdminMessageAccessor>) => null;`,
      `type Box<T> = { value: T };
      const label = (box: Box<Box<AdminMessageAccessor>>) => null;`,
      `interface Base<T> { value: T }
      interface Props extends Base<AdminMessageAccessor> { id: string }
      const label = (props: Props) => null;`,
      `type Props = { copy: AdminMessageAccessor } | { copy: string };
      const label = (copy: Props["copy"]) => null;`,
      `type Props = { copy: string } | { copy: AdminMessageAccessor };
      const label = (props: Pick<Props, "copy">) => null;`,
      `type Failed<T> = (copy: T) => string;
      const configure = (failed: Failed<AdminMessageAccessor>) => null;`,
      `interface Rpc<T> { failed(copy: T): string }
      const configure = (rpc: Rpc<AdminMessageAccessor>) => null;`,
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      const label = (props: { [K in keyof PriceProps]: PriceProps[K] }) => null;`,
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      type Shown = "id" | "t";
      const label = (props: Pick<PriceProps, Shown>) => null;`,
      "const label = (copy: Exclude<string | AdminMessageAccessor, string>) => null;",
      "const label = (copy: Extract<string | AdminMessageAccessor, Function>) => null;",
      "const label = (copy: Extract<string | AdminMessageAccessor, (key: Key) => string>) => null;",
      "const label = (copy: Exclude<AdminMessageAccessor, () => number>) => null;",
      "const label = (copy: Exclude<AdminMessageAccessor, (key: Key) => number>) => null;",
      `import type { Label } from "./label";
      const label = (copy: Exclude<string | AdminMessageAccessor, Label>) => null;`,
      `type Copy = string | AdminMessageAccessor;
      const label = (copy: Exclude<Copy, string>) => null;`,
      `type Key<T> = T;
      interface PriceProps { id: string; t: StorefrontMessageAccessor }
      const label = (props: Pick<PriceProps, Key<"t">>) => null;`,
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      const label = (props: Pick<PriceProps, Exclude<keyof PriceProps, "id">>) => null;`,
      'const label = (copy: import("#lib/messages").AdminMessageAccessor) => null;',
      'const label = (props: Pick<Record<string, AdminMessageAccessor>, "primary">) => null;',
      `type Copy<T> = T extends string ? string : AdminMessageAccessor;
      const label = (copy: Copy<number>) => null;`,
      `type Copy<T> = T extends string ? string : AdminMessageAccessor;
      const label = (copy: Copy<string | number>) => null;`,
      `type Text<T> = T extends string ? never : T;
      const label = (copy: Text<string | AdminMessageAccessor>) => null;`,
      `type Box<T> = { value: T };
      const label = (box: Exclude<Box<AdminMessageAccessor>, Box<string>>) => null;`,
      "const label = (t = defaultAccessor) => format(t);",
      'const label = ({ t = defaultAccessor } = {}) => t("a.b");',
      `type Copy<T> = string extends T ? string : AdminMessageAccessor;
      const label = (copy: Copy<number>) => null;`,
      "const label = (translate: [AdminMessageAccessor][0]) => null;",
      `type Copies = readonly [kind: Kind, t: AdminMessageAccessor];
      const label = (translate: Copies[1]) => null;`,
      "const label = (translate: AdminMessageAccessor[][number]) => null;",
      "const label = (props: { id: string } & { t: AdminMessageAccessor }) => null;",
      "const label = (translate: AdminMessageAccessor & { brand: true }) => null;",
      "const label = (translate: [string, ...AdminMessageAccessor[]][2]) => null;",
      "const label = (translate: [string, ...string[], AdminMessageAccessor][1]) => null;",
      'const labels = pairs.map(([t]) => t("a.b"));',
      'const labels = pairs.map(([, { t }]) => t("a.b"));',
      "const labels = pairs.map(([kind, t = defaultAccessor]) => format(kind, t));",
      `type Copy<T> = T extends string ? string : AdminMessageAccessor;
      const label = (copy: Copy<1>) => null;`,
      `type Text<T> = T extends AdminMessageAccessor ? T : string;
      const label = (copy: Text<string | AdminMessageAccessor>) => null;`,
      "const label = (translate: AdminMessageAccessor & (() => number)) => null;",
      "const label = (props: { t: AdminMessageAccessor } & { t: { brand: true } }) => null;",
      "const label = (named: Extract<AdminMessageAccessor, { name: string }>) => null;",
      `type Copy<T> = T extends "translated" ? AdminMessageAccessor : string;
      const label = (copy: Copy<"plain" | "translated">) => null;`,
      `type Copy<T> = T extends true ? AdminMessageAccessor : string;
      const label = (copy: Copy<boolean>) => null;`,
      "const label = (translate: NonNullable<AdminMessageAccessor | undefined>) => null;",
      "const label = (translate: Exclude<AdminMessageAccessor, Extract<AdminMessageAccessor, Kind>>) => null;",
      "const label = (translate: { 0: AdminMessageAccessor; id: string }[0]) => null;",
      "const label = (props: { [KEY]: AdminMessageAccessor }) => null;",
      `interface PriceProps { id: string; t: AdminMessageAccessor }
      type Without<T> = { [K in keyof T as Exclude<K, "id">]: T[K] };
      const label = (props: Without<PriceProps>) => null;`,
      `interface PriceProps { id: string; t: AdminMessageAccessor }
      type Renamed<T> = { [K in keyof T as Capitalize<K>]: T[K] };
      const label = (props: Renamed<PriceProps>) => null;`,
      `interface PriceProps { id: string; t: AdminMessageAccessor }
      const label = (props: { [K in keyof PriceProps & string]: PriceProps[K] }) => null;`,
      'const label = (props: Record<"t" | "id", AdminMessageAccessor>) => null;',
      `type Copy<T> = T extends unknown[] ? string : AdminMessageAccessor;
      const label = (copy: Copy<readonly string[]>) => null;`,
      `interface Labelled { label?: string }
      type Copy<T> = T extends { label: string } ? string : AdminMessageAccessor;
      const label = (copy: Copy<Labelled>) => null;`,
      `interface Labelled extends Labels { id: string }
      type Copy<T> = T extends { label: string } ? AdminMessageAccessor : string;
      const label = (copy: Copy<Labelled>) => null;`,
      "const label = (props: Record<keyof Labels, AdminMessageAccessor>) => null;",
      `interface Named extends Labels {}
      const label = (props: Record<keyof Named, AdminMessageAccessor>) => null;`,
      `type Copy = (string | number) extends string ? string : AdminMessageAccessor;
      const label = (copy: Copy) => null;`,
      "const label = (props: Record<keyof ({ a: string; t: string } | { t: number }), AdminMessageAccessor>) => null;",
      `type Value = string;
      type Box = { value: Value };
      const setUp = () => {
        type Value = AdminMessageAccessor;
        type OtherBox = { value: Value };
        const label = (box: Exclude<OtherBox, Box>) => null;
      };`,
      "const label = <K extends string | number,>(copy: K extends 1 ? AdminMessageAccessor : null) => null;",
      "const label = (props: Pick<{ id: string; t: AdminMessageAccessor }, Shown>) => null;",
      "const label = (props: Omit<{ id: string; t: AdminMessageAccessor }, Hidden>) => null;",
      'const label = (props: Pick<{ id: string; t: AdminMessageAccessor }, Exclude<"id" | "t", "id" | number>>) => null;',
      "const label = (props: Omit<{ t: AdminMessageAccessor }, number>) => null;",
      `type Copy<T> = T extends string ? AdminMessageAccessor : string;
      const label = (copy: Copy<never | "a">) => null;`,
      `type Copy<T> = T extends Array<string> ? string : AdminMessageAccessor;
      const label = (copy: Copy<ReadonlyArray<string>>) => null;`,
      `type Copies = { [K in "0" | "1"]: [string, AdminMessageAccessor][K] };
      const label = (props: Pick<Copies, "1">) => null;`,
      "const label = (props: Record<Exclude<1, '1'>, AdminMessageAccessor>) => null;",
      "const label = (translate: ReturnType<() => AdminMessageAccessor>) => null;",
      `const load = (locale: string): Promise<Copy> => read(locale);
      interface Copy { id: string; t: AdminMessageAccessor }
      const label = (copy: Awaited<ReturnType<typeof load>>) => null;`,
      `function load(locale: string): { t: AdminMessageAccessor } { return read(locale); }
      const label = (translate: ReturnType<typeof load>["t"]) => null;`,
      `type Load<T> = (locale: string) => T;
      const label = (translate: ReturnType<Load<AdminMessageAccessor>>) => null;`,
      `type Shown<T> = T extends Kind ? string : number;
      type Copy<T> = T extends Shown<Kind[]> ? string : AdminMessageAccessor;
      const label = (copy: Copy<string>) => null;`,
      `type Copy<T> = T extends { kind: "a" } | { kind: "b" } ? AdminMessageAccessor : string;
      const label = (copy: Copy<{ kind: "a" | "b" }>) => null;`,
      `type Copy<T> = T extends string[] ? string : AdminMessageAccessor;
      const label = (copy: Copy<(string | number)[]>) => null;`,
      "const label = (copy: Exclude<{ id: string } | AdminMessageAccessor, Kind> & { brand: true }) => null;",
      "const label = (translate: [string, ...AdminMessageAccessor[]][1]) => null;",
      "const label = (translate: [string, ...Array<AdminMessageAccessor>][1]) => null;",
      `type Copy = { value: { id: string } } extends { value: { id: "x" } } ? string : AdminMessageAccessor;
      const label = (copy: Copy) => null;`,
      `type Copy<T> = T extends { length: number } ? AdminMessageAccessor : string;
      const label = (copy: Copy<string>) => null;`,
      `type Copy<T> = T extends {} ? AdminMessageAccessor : string;
      const label = (copy: Copy<"a" | null>) => null;`,
      "const label = (props: ({ id: string } | { t: string }) & { t: AdminMessageAccessor }) => null;",
      "const label = (translate: [...[string, AdminMessageAccessor]][1]) => null;",
      "const label = (translate: [...string[], ...[string, AdminMessageAccessor]][0]) => null;",
      `type Copy<T> = T extends ["a"] | ["b"] ? AdminMessageAccessor : string;
      const label = (copy: Copy<["a" | "b"]>) => null;`,
      `type Tree<T> = T | Tree<T>[];
      const label = (tree: Tree<AdminMessageAccessor>) => null;`,
      "const label = (props: PropsWithChildren<{ t: AdminMessageAccessor }>) => null;",
      "const label = (props: { [name: string]: AdminMessageAccessor }) => null;",
      "const label = (props: Record<string, AdminMessageAccessor>) => null;",
      'const label = (props: { [K in "t"]: AdminMessageAccessor }) => null;',
      "const label = <K,>(copy: K extends string ? AdminMessageAccessor : null) => null;",
      'const label = ({ copy: { t } }: { copy: Copy }) => t("a.b");',
      'const label = ({ translate: t }: Copy) => t("a.b");',
      // An element of an array or a tuple.
      "const label = (args: readonly AdminMessageAccessor[]) => null;",
      "const label = (args: [AdminMessageAccessor]) => null;",
      "const label = (...args: [kind: Kind, t?: AdminMessageAccessor]) => null;",
      "const label = (args: [Kind, ...AdminMessageAccessor[]]) => null;",
      // A selection of props that keeps the accessor.
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      const Price = (props: Pick<PriceProps, "id" | "t">) => null;`,
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      const Price = (props: Omit<PriceProps, "id">) => null;`,
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      interface SaleProps extends Omit<PriceProps, "id"> { until: string }
      const Sale = (props: SaleProps) => null;`,
      // A function type's parameter.
      "type Failed = (t: AdminMessageAccessor) => string;",
      "interface Rpc { failed: (t: AdminMessageAccessor) => string }",
      "interface Rpc { failed(t: AdminMessageAccessor): string }",
      // Reported once, where the parameter is written.
      "const configure = (failed: (t: AdminMessageAccessor) => string) => null;",
      `interface Rpc<T> { data: T; failed: (t: AdminMessageAccessor) => string }
      const configure = (rpc: Rpc<string>) => null;`,
      // A callback's parameter, which takes its type from the call.
      'readSettings({ failed: (t) => t("a.b") });',
      'readSettings({ refused: (error, t) => ({ message: t("a.b") }) });',
      "readSettings({ refused: (error, t) => refusedField(error, t) });",
      "readSettings({ failed: (t) => <Price t={t} /> });",
      'const label = (t: (key: "a.b") => string) => t("a.b");',
    ].map((code) => ({ code, errors: [{ messageId: "parameter" }] })),
    valid: [
      'const label = async (locale: Locale) => { const t = await getMessagesFor(locale); return t("a.b"); };',
      'const Price = () => { const t = useClientMessages(); return t("a.b"); };',
      "export const getMessages: () => Promise<AdminMessageAccessor> = load;",
      "const load = (read: () => Promise<AdminMessageAccessor>) => null;",
      "const label = (key: AdminMessageKey) => null;",
      // A `t` that is something else.
      "tags.map((t) => t.name);",
      'const run = (t: (name: string) => void) => t("adds a tag");',
      "tags.map((t) => ({ id: t.id, label: format(t) }));",
      "tags.filter((t) => t !== current);",
      "const ease = (t: number) => Math.min(t, 1);",
      "const name = (t: Tag) => format(t);",
      `interface TagProps { t: Tag }
      const TagName = ({ t }: TagProps) => format(t);`,
      "const label = ({ locale }: Omit<PriceProps, 't'>) => locale;",
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      const Price = (props: Omit<PriceProps, "t">) => null;`,
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      const Price = (props: Pick<PriceProps, "id">) => null;`,
      "const label = (text: ReturnType<AdminMessageAccessor>) => text;",
      "const label = (args: Parameters<AdminMessageAccessor>) => args;",
      `interface PriceProps { t: StorefrontMessageAccessor }
      const outer = () => {
        interface PriceProps { id: string }
        return (props: PriceProps) => props.id;
      };`,
      `interface Base<T> { value: T }
      interface Props extends Base<string> { id: string }
      const label = (props: Props) => props.value;`,
      `interface Base<T, U = T> { load: () => T; value: U }
      const label = (props: Base<AdminMessageAccessor, string>) => null;`,
      `interface Props { position: { t: number } }
      const ease = ({ t }: Props["position"]) => Math.min(t, 1);`,
      // A type that leads back to itself, which TypeScript reports.
      `interface Loop { a: Loop["b"]; b: Loop["a"] }
      const label = (loop: Loop) => null;`,
      "const label = <T extends U, U extends T>(value: T) => null;",
      `interface Loop extends Loop { id: string }
      const label = ({ id }: Loop) => id;`,
      `type Failed<T> = (copy: T) => string;
      const configure = (failed: Failed<string>) => null;`,
      'const ease = ({ t }: { [K in "t"]: number }) => Math.min(t, 1);',
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      const label = (props: { [K in "id"]: PriceProps[K] }) => null;`,
      `import type { PropsWithChildren } from "react";
      const ease = ({ t }: PropsWithChildren<{ t: number }>) => Math.min(t, 1);`,
      "const label = <K extends K>(key: K) => null;",
      "type Key = Key; const label = (props: Pick<Props, Key>) => null;",
      "const display = (text: Exclude<string | AdminMessageAccessor, AdminMessageAccessor>) => text;",
      "const display = (text: Extract<string | AdminMessageAccessor, string>) => text;",
      "const display = (text: Extract<AdminMessageAccessor, () => number>) => text;",
      "const display = (text: Exclude<string | AdminMessageAccessor, object>) => text;",
      `interface PriceProps { t: StorefrontMessageAccessor }
      const display = (text: Extract<string | PriceProps, string>) => text;`,
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      type Copy = { [K in keyof PriceProps]: PriceProps[K] };
      const label = (props: Pick<Copy, "id">) => null;`,
      `interface PriceProps { t: StorefrontMessageAccessor }
      const display = (text: Exclude<string | PriceProps, PriceProps>) => text;`,
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      const label = (props: Pick<PriceProps, Exclude<keyof PriceProps, "t">>) => null;`,
      "const ease = ({ t }: Exclude<{ t: number } | null, null>) => Math.min(t, 1);",
      `interface Base { t: number | AdminMessageAccessor }
      interface EaseProps extends Base { t: number }
      const ease = ({ t }: EaseProps) => Math.min(t, 1);`,
      `type Copy<T> = T extends string ? string : AdminMessageAccessor;
      const display = (text: Copy<string>) => text;`,
      `type Text<T> = T extends string ? T : never;
      const display = (text: Text<string | AdminMessageAccessor>) => text;`,
      `type Box<T> = { value: T };
      const display = (box: Extract<Box<AdminMessageAccessor>, Box<string>>) => box;`,
      `type Box<T> = { value: T };
      const display = (box: Exclude<Box<AdminMessageAccessor>, Box<AdminMessageAccessor>>) => box;`,
      "const ease = (t = 0) => Math.min(t, 1);",
      "const ease = ({ t = -1 }) => Math.min(t, 1);",
      "const ease = ({ t } = { t: 0 }) => Math.min(t, 1);",
      `type Copy<T> = string extends T ? string : AdminMessageAccessor;
      const display = (text: Copy<string>) => text;`,
      `type Copy<T> = "a" extends T ? string : AdminMessageAccessor;
      const display = (text: Copy<"a">) => text;`,
      `type EaseProps = { t: number | AdminMessageAccessor } & { t: number };
      const ease = ({ t }: EaseProps) => Math.min(t, 1);`,
      "const display = (text: (string | AdminMessageAccessor) & string) => text;",
      "const display = (kind: [Kind, AdminMessageAccessor][0]) => kind;",
      'const count = (length: AdminMessageAccessor[]["length"]) => length;',
      `interface Loop extends Checked<Loop> { id: string }
      type Checked<T> = T extends { id: 1 } ? { a: 1 } : { b: 1 };
      const label = (loop: Loop) => null;`,
      `interface Loop extends Narrowed { id: string }
      type Narrowed = { t: Loop } & { t: { id: string } };
      const label = (loop: Loop) => null;`,
      "const display = (text: [string, ...AdminMessageAccessor[]][0]) => text;",
      `type Copy<T> = T extends string ? string : AdminMessageAccessor;
      const display = (text: Copy<"hello">) => text;`,
      `type Copy<T> = T extends number ? string : AdminMessageAccessor;
      const display = (text: Copy<-1>) => text;`,
      `type Copy<T> = T extends boolean ? string : AdminMessageAccessor;
      const display = (text: Copy<true>) => text;`,
      `type Copy<T> = T extends string ? string : AdminMessageAccessor;
      const display = (text: Copy<[id: "hello"][0]>) => text;`,
      `type Copy<T> = T extends AdminMessageAccessor ? T : string;
      const display = (text: Copy<"hello">) => text;`,
      "const ease = ([t]: [number]) => Math.min(t, 1);",
      "const ease = ([t] = [0]) => Math.min(t, 1);",
      "const ease = ([, t = 0]) => Math.min(t, 1);",
      "const display = (kind: Extract<Kind | AdminMessageAccessor, { id: string }>) => kind;",
      "const display = (kinds: Extract<AdminMessageAccessor, readonly string[] | [Kind]>) => kinds;",
      `type Copy<T> = T extends "translated" ? AdminMessageAccessor : string;
      const display = (text: Copy<"plain">) => text;`,
      `type Copy<T> = T extends "translated" ? AdminMessageAccessor : string;
      const display = (text: Copy<string>) => text;`,
      `type Copy<T> = T extends 'plain' ? string : AdminMessageAccessor;
      const display = (text: Copy<"plain">) => text;`,
      "const display = (text: Extract<string | AdminMessageAccessor, NonNullable<string | null>>) => text;",
      "const display = (text: Exclude<string | AdminMessageAccessor, NonNullable<AdminMessageAccessor | null>>) => text;",
      "const display = (value: { 0: string; t: AdminMessageAccessor }[0]) => value;",
      'const display = (props: { [K in "t" as never]: AdminMessageAccessor }) => null;',
      `interface PriceProps { id: string; t: AdminMessageAccessor }
      type Without<T> = { [K in keyof T as Exclude<K, "t">]: T[K] };
      const display = (props: Without<PriceProps>) => null;`,
      `interface PriceProps { id: string; t: AdminMessageAccessor }
      type Without<T> = { [K in keyof T as K extends "t" ? never : K]: T[K] };
      const display = (props: Without<PriceProps>) => null;`,
      `interface PriceProps { id: string; t: AdminMessageAccessor }
      const display = (props: Pick<PriceProps, Extract<keyof PriceProps, string> & "id">) => null;`,
      "const display = (props: Record<never, AdminMessageAccessor>) => null;",
      'const display = (props: Record<Exclude<"t", "t">, AdminMessageAccessor>) => null;',
      `type Copy<T> = T extends object ? string : AdminMessageAccessor;
      const display = (text: Copy<string[] | { id: string } | (() => void)>) => text;`,
      `type Copy<T> = T extends object ? AdminMessageAccessor : string;
      const display = (text: Copy<string>) => text;`,
      `type Copy<T> = T extends readonly unknown[] ? string : AdminMessageAccessor;
      const display = (text: Copy<string[] | [Kind]>) => text;`,
      `interface Labelled { label: string }
      type Copy<T> = T extends { label: string } ? string : AdminMessageAccessor;
      const display = (text: Copy<Labelled>) => text;`,
      `type Copy<T> = T extends { label: string } ? AdminMessageAccessor : string;
      const display = (text: Copy<{ id: string }>) => text;`,
      "const display = (props: { [K in keyof {}]: AdminMessageAccessor }) => null;",
      "const display = (props: Record<keyof {}, AdminMessageAccessor>) => null;",
      'const display = (props: Record<keyof Omit<{ t: string }, "t">, AdminMessageAccessor>) => null;',
      `type Rows = Rows[];
      type Lists = Lists[];
      type Copy = Rows extends Lists ? string : string[];
      const display = (text: Copy) => text;`,
      `type Copy = (string | number) extends string ? AdminMessageAccessor : string;
      const display = (text: Copy) => text;`,
      "const display = (props: Record<keyof ({ a: string } | { b: number }), AdminMessageAccessor>) => null;",
      'const display = (props: Record<Exclude<"t", string>, AdminMessageAccessor>) => null;',
      'const display = (props: Pick<{ id: string; t: AdminMessageAccessor }, Exclude<"id" | "t", "t">>) => null;',
      "const display = (props: Omit<{ t: AdminMessageAccessor }, string>) => null;",
      `type Copy<T> = T extends string ? AdminMessageAccessor : string;
      const display = (text: Copy<never>) => text;`,
      `type Copy<T> = T extends { id?: string } ? string : AdminMessageAccessor;
      const display = (text: Copy<{}>) => text;`,
      `type Copy<T> = T extends { id?: string } ? AdminMessageAccessor : string;
      const display = (text: Copy<{ label: string }>) => text;`,
      `type Copy<T> = T extends Array<string> ? string : AdminMessageAccessor;
      const display = (text: Copy<string[]>) => text;`,
      `type Copies = { [K in "0" | "1"]: [string, AdminMessageAccessor][K] };
      const display = (props: Pick<Copies, "0">) => null;`,
      `const load = (locale: string): Promise<{ locale: string }> => read(locale);
      const display = (copy: Awaited<ReturnType<typeof load>>) => copy;`,
      `const load = (locale: string): Promise<Copy> => read(locale);
      interface Copy { id: string; t: AdminMessageAccessor }
      const display = (id: Awaited<ReturnType<typeof load>>["id"]) => id;`,
      `type Copy<T> = T extends { value: string | number } ? string : AdminMessageAccessor;
      const display = (text: Copy<{ value: string }>) => text;`,
      `type Copy<T> = T extends (string | number)[] ? string : AdminMessageAccessor;
      const display = (text: Copy<string[]>) => text;`,
      `type Copy = [number, ...string[]][1] extends string ? string : AdminMessageAccessor;
      const display = (text: Copy) => text;`,
      `type Copy = { value: { id: "x" } } extends { value: { id: string } } ? string : AdminMessageAccessor;
      const display = (text: Copy) => text;`,
      `type Nest = { value: Nest };
      type Rest = [...Rest];
      type Copy = Nest extends { value: { value: Rest } } ? string : string[];
      const display = (text: Copy | Rest[0]) => text;`,
      `type Copy<T> = T extends unknown[] ? AdminMessageAccessor : string;
      const display = (text: Copy<{ id: string }>) => text;`,
      `type Copy<T> = T extends { id: string } ? AdminMessageAccessor : string;
      const display = (text: Copy<string | number[]>) => text;`,
      `type Copy<T> = T extends {} ? AdminMessageAccessor : string;
      const display = (text: Copy<null | undefined>) => text;`,
      `type Copy = never extends string ? string : AdminMessageAccessor;
      const display = (text: Copy) => text;`,
      `type Copy = string extends never ? AdminMessageAccessor : string;
      const display = (text: Copy) => text;`,
      "const display = (text: [...[string, AdminMessageAccessor]][0]) => text;",
      `type Copy = undefined extends void ? string : AdminMessageAccessor;
      const display = (text: Copy) => text;`,
      `type Copy<T> = T extends [string, number] ? string : AdminMessageAccessor;
      const display = (text: Copy<["a", 1]>) => text;`,
      `type Copy<T> = T extends [string, number] ? AdminMessageAccessor : string;
      const display = (text: Copy<[string] | string[]>) => text;`,
      `type Grow<T> = { t: Grow<{ t: T }> } & { t: Grow<T> };
      const label = ({ t }: Grow<string>) => t;`,
      `type Loader<T> = () => T;
      const label = (read: Loader<AdminMessageAccessor>) => null;`,
      "const ease = ({ position: { t } }: { position: { t: number } }) => Math.min(t, 1);",
      "const ease = ({ t }: { [name: string]: number }) => Math.min(t, 1);",
      "const ease = ({ t }: Record<string, number>) => Math.min(t, 1);",
      "const field = (key: keyof { t: AdminMessageAccessor }) => key;",
      `interface PriceProps { id: string; t: StorefrontMessageAccessor }
      const label = (id: PriceProps["id"]) => null;`,
      `interface Base { t: number }
      interface EaseProps extends Base { from: number }
      const ease = ({ t }: EaseProps) => Math.min(t, 1);`,
      `interface EaseProps { t: number }
      const ease = ({ t }: Readonly<EaseProps>) => Math.min(t, 1);`,
      'const run = (t) => { it("a", () => { t(); }); };',
      // Another function's `t`, not the one the callback is handed.
      'const all = async (locale: Locale) => { const t = await getMessagesFor(locale); return kinds.map((kind) => t("a.b")); };',
    ],
  });
});
