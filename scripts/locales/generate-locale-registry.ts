import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import type { MessageTree } from "@publira/intl";
import { validateCatalogs } from "@publira/intl/validation";

import {
  catalogGluedParentheses,
  spacesParentheses,
} from "../../packages/scripts-shared/src/half-width-parentheses.ts";
import {
  isJsonObject,
  isJsonString,
} from "../../packages/scripts-shared/src/json-value.ts";
import type { JsonValue } from "../../packages/scripts-shared/src/json-value.ts";
import {
  cjkLatinSpaces,
  leavesSpacingToRenderer,
} from "./cjk-latin-spacing.ts";
import { renderDartMessages } from "./dart-messages.ts";
import { fullStopEllipses } from "./ellipsis.ts";
import { renderGoCurrencyFormats } from "./go-currency.ts";
import { renderGoDateTimeFormats } from "./go-datetime.ts";
import { renderGoLocales, renderGoMessages } from "./go-messages.ts";
import { quantityProblems } from "./quantity-functions.ts";

const root = path.resolve(import.meta.dirname, "../..");
const indexPath = path.resolve(root, "locales/index.json");
const i18nPackagePath = path.resolve(root, "packages/i18n/package.json");
const newline = "\n";
const check = process.argv.at(2) === "--check";
const catalogTypePath = "./src/__generated__/locale-message-types.d.ts";

const fail = (message: string): never => {
  throw new Error(`Invalid locales/index.json: ${message}`);
};

const i18nPackage: JsonValue = JSON.parse(
  readFileSync(i18nPackagePath, "utf-8")
);

const packageExports =
  isJsonObject(i18nPackage) && isJsonObject(i18nPackage.exports)
    ? i18nPackage.exports
    : undefined;

const catalogExport =
  packageExports && isJsonObject(packageExports["./catalog"])
    ? packageExports["./catalog"]
    : undefined;

if (!catalogExport || catalogExport.types !== catalogTypePath) {
  throw new Error(
    `packages/i18n/package.json must export ${catalogTypePath} as the @publira/i18n/catalog type entry`
  );
}

const checkCatalogCopy = (code: string, catalog: MessageTree): void => {
  const problems = quantityProblems(catalog).map((problem) => `  ${problem}`);
  const spacingIsRendered = leavesSpacingToRenderer(code);
  const parenthesesAreSpaced = spacesParentheses(code);

  const checkTree = (tree: MessageTree, prefix: string) => {
    for (const [name, child] of Object.entries(tree)) {
      const key = prefix ? `${prefix}.${name}` : name;

      if (!isJsonString(child)) {
        checkTree(child, key);
        continue;
      }

      for (const excerpt of fullStopEllipses(child)) {
        problems.push(
          `  ${key}: an ellipsis written as full stops instead of … in ${JSON.stringify(excerpt)}`
        );
      }

      if (spacingIsRendered) {
        for (const excerpt of cjkLatinSpaces(child)) {
          problems.push(
            `  ${key}: a space between CJK and Latin text in ${JSON.stringify(excerpt)}`
          );
        }
      }

      if (parenthesesAreSpaced) {
        for (const excerpt of catalogGluedParentheses(child)) {
          problems.push(
            `  ${key}: a half-width parenthesis without a space on its outer side in ${JSON.stringify(excerpt)}`
          );
        }
      }
    }
  };

  checkTree(catalog, "");

  if (problems.length > 0) {
    throw new Error(`Invalid locales/${code}.json:\n${problems.join(newline)}`);
  }
};

const index: JsonValue = JSON.parse(readFileSync(indexPath, "utf-8"));

const listedLocales =
  isJsonObject(index) &&
  Array.isArray(index.locales) &&
  index.locales.length > 0
    ? index.locales
    : fail("locales must be a non-empty array");

const localeCode = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u;

const locales = listedLocales.map((locale) => {
  if (
    !isJsonObject(locale) ||
    !isJsonString(locale.code) ||
    !localeCode.test(locale.code) ||
    !isJsonString(locale.intl) ||
    !locale.intl ||
    !isJsonString(locale.label) ||
    !locale.label
  ) {
    return fail("each locale needs a valid code, intl value, and label");
  }

  return { code: locale.code, intl: locale.intl, label: locale.label };
});

const codes = new Set<string>();
const rawCatalogs = new Map<string, unknown>();

for (const locale of locales) {
  if (codes.has(locale.code)) {
    fail(`locale code ${JSON.stringify(locale.code)} is duplicated`);
  }

  codes.add(locale.code);

  const catalogPath = path.resolve(root, `locales/${locale.code}.json`);

  if (!existsSync(catalogPath)) {
    fail(`catalog locales/${locale.code}.json does not exist`);
  }

  rawCatalogs.set(locale.code, JSON.parse(readFileSync(catalogPath, "utf-8")));
}

const catalogCodes = new Set(
  readdirSync(path.resolve(root, "locales"), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name.slice(0, -".json".length))
    .filter((code) => code !== "index")
);

for (const code of codes) {
  catalogCodes.delete(code);
}

if (catalogCodes.size > 0) {
  fail(`catalogs missing from locales: ${[...catalogCodes].join(", ")}`);
}

const diagnostics = validateCatalogs(Object.fromEntries(rawCatalogs));

if (diagnostics.length > 0) {
  const lines = diagnostics.map(({ locale, key, message }) => {
    const file = `locales/${locale}.json`;
    const location = key ? `${file}:${key}` : file;

    return `  ${location}: ${message}`;
  });

  throw new Error(`Invalid message catalogs:\n${lines.join(newline)}`);
}

// SAFETY: validateCatalogs checked that each catalog is an object with string leaves.
const catalogs = rawCatalogs as ReadonlyMap<string, MessageTree>;

for (const [code, catalog] of catalogs) {
  checkCatalogCopy(code, catalog);
}

const quote = (value: string) => JSON.stringify(value);

/**
 * The binding a catalog is imported under. A locale code carrying a subtag is
 * a valid BCP 47 tag and not a valid JavaScript identifier, so `zh-Hans` binds
 * as `zhHans`; the code itself stays the key of every generated record.
 */
const binding = (code: string): string =>
  code
    .split("-")
    .map((segment, position) =>
      position === 0
        ? segment
        : `${segment.slice(0, 1).toUpperCase()}${segment.slice(1)}`
    )
    .join("");

/** The same code as a property name, quoted only when it has to be. */
const property = (code: string): string =>
  /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(code) ? code : quote(code);

/**
 * The one-line form while it stays inside the formatter's print width, and the
 * wrapped form once a longer code pushes it past. Emitting what the formatter
 * would produce keeps a locale added later from rewriting the lines above it.
 */
const printWidth = 80;

const fitted = (oneLine: string, wrapped: string): string =>
  oneLine.length <= printWidth ? oneLine : wrapped;

const imports = locales
  .map(
    ({ code }) =>
      `import ${binding(code)} from "../../../../locales/${code}.json" with { type: "json" };`
  )
  .join(newline);

const typeImports = locales
  .map(
    ({ code }) =>
      `import type ${binding(code)} from "../../../../locales/${code}.json";`
  )
  .join(newline);

const dynamicImports = locales
  .map(({ code }) => {
    const call = `import("../../../../locales/${code}.json", { with: { type: "json" } })`;

    return `  ${property(code)}: async () =>${newline}    (await ${call})${newline}      .default,`;
  })
  .join(newline);

const catalogMembers = locales.map(({ code }) => `typeof ${binding(code)}`);

/** The union a catalog type alias is declared as, wrapped the way the formatter wraps one. */
const unionSeparator = `${newline}  | `;

const catalogUnion = (declaration: string): string =>
  fitted(
    `${declaration} = ${catalogMembers.join(" | ")};`,
    `${declaration} =${unionSeparator}${catalogMembers.join(unionSeparator)};`
  );

const codesLiteral = locales.map(({ code }) => quote(code)).join(", ");

const localeDetails = locales
  .map(
    ({ code, intl, label }) =>
      `  ${property(code)}: { intl: ${quote(intl)}, label: ${quote(label)} },`
  )
  .join(newline);

const catalogEntries = locales
  .map(({ code }) => `  ${property(code)}: ${binding(code)}MatchesCatalogs,`)
  .join(newline);

const exactCatalogs = locales
  .map(({ code }) => {
    const name = `${binding(code)}MatchesCatalogs`;
    const oneLine = `const ${name}: ExactCatalog<typeof ${binding(code)}, LocaleMessages> = ${binding(code)};`;

    return fitted(
      oneLine,
      `const ${name}: ExactCatalog<${newline}  typeof ${binding(code)},${newline}  LocaleMessages${newline}> = ${binding(code)};`
    );
  })
  .join(newline);

const generatedHeader =
  "// Code generated by scripts/locales/generate-locale-registry.ts; DO NOT EDIT.";

const files = new Map([
  [
    "packages/i18n/src/__generated__/locale-registry.ts",
    `${generatedHeader}${newline}${newline}const localeCodes = [${codesLiteral}] as const;${newline}${newline}export type Locale = (typeof localeCodes)[number];${newline}${newline}export const getLocales = (): readonly [Locale, ...Locale[]] =>${newline}  [...localeCodes] as [Locale, ...Locale[]];${newline}${newline}const localeDetails = {${newline}${localeDetails}${newline}} as const satisfies Record<Locale, { intl: string; label: string }>;${newline}${newline}export const getIntlLocale = (locale: Locale): string =>${newline}  localeDetails[locale].intl;${newline}${newline}export const getLocaleLabel = (locale: Locale): string =>${newline}  localeDetails[locale].label;${newline}`,
  ],
  [
    "packages/i18n/src/__generated__/locale-catalogs.ts",
    `${generatedHeader}${newline}${newline}import type { ExactCatalog } from "@publira/intl";${newline}${newline}${imports}${newline}import type { Locale } from "./locale-registry";${newline}${newline}${catalogUnion("export type LocaleMessages")}${newline}${newline}${exactCatalogs}${newline}${newline}export const CATALOGS: Readonly<Record<Locale, LocaleMessages>> = {${newline}${catalogEntries}${newline}};${newline}`,
  ],
  [
    "packages/i18n/src/__generated__/locale-message-types.d.ts",
    `${generatedHeader}${newline}${newline}import type { MessageKey } from "@publira/intl";${newline}${newline}import type { Locale, SharedRpcDisposition } from "../../dist/index.mjs";${newline}${newline}${typeImports}${newline}${newline}${catalogUnion("export type SharedMessages")}${newline}${newline}export declare const sharedCatalog: (locale: Locale) => SharedMessages;${newline}${newline}export declare const sharedMessage: (${newline}  key: MessageKey<SharedMessages>,${newline}  locale: Locale${newline}) => string;${newline}${newline}export declare const sharedRpcErrorMessage: (${newline}  disposition: SharedRpcDisposition | string,${newline}  locale: Locale${newline}) => string | undefined;${newline}${newline}export type { SharedRpcDisposition };${newline}`,
  ],
  [
    "packages/i18n/src/__generated__/locale-messages.ts",
    `${generatedHeader}${newline}${newline}import type { LocaleMessages } from "./locale-catalogs";${newline}import { getIntlLocale } from "./locale-registry";${newline}import type { Locale } from "./locale-registry";${newline}${newline}const importers = {${newline}${dynamicImports}${newline}} satisfies Record<Locale, () => Promise<LocaleMessages>>;${newline}${newline}export const loadLocaleMessages = (locale: Locale): Promise<LocaleMessages> =>${newline}  importers[locale]();${newline}${newline}export const loadLocaleMessageCatalog = async (${newline}  locale: Locale${newline}): Promise<{ catalog: LocaleMessages; locale: string }> => ({${newline}  catalog: await loadLocaleMessages(locale),${newline}  locale: getIntlLocale(locale),${newline}});${newline}`,
  ],
  [
    "packages/i18n/src/__generated__/locale-loader-types.d.ts",
    `${generatedHeader}${newline}${newline}import type { SharedMessages } from "./locale-message-types";${newline}import type { Locale } from "./locale-registry";${newline}${newline}export declare const loadLocaleMessages: (${newline}  locale: Locale${newline}) => Promise<SharedMessages>;${newline}${newline}export declare const loadLocaleMessageCatalog: (${newline}  locale: Locale${newline}) => Promise<{ catalog: SharedMessages; locale: string }>;${newline}`,
  ],
  ["server/internal/locale/gen/locales.go", renderGoLocales(locales)],
  [
    "server/internal/locale/gen/messages.go",
    renderGoMessages(locales, catalogs),
  ],
  ["server/internal/locale/gen/datetime.go", renderGoDateTimeFormats(locales)],
  ["server/internal/locale/gen/currency.go", renderGoCurrencyFormats(locales)],
  [
    "mobile/lib/l10n/gen/app_messages.dart",
    renderDartMessages(locales, catalogs),
  ],
]);

for (const [outputPath, content] of files) {
  const absolutePath = path.resolve(root, outputPath);

  if (check) {
    if (
      !existsSync(absolutePath) ||
      readFileSync(absolutePath, "utf-8") !== content
    ) {
      fail(`${outputPath} is out of date; run pnpm locales:generate`);
    }

    continue;
  }

  mkdirSync(path.dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, content);
}
