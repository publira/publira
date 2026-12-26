import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

import { isStringLiteral } from "./string-literal.ts";

/** A module under the `dist/` of a package, scoped or not. */
const PACKAGE_DIST = /^(?:@[^/]+\/)?[^./#@][^/]*\/dist\//u;

/**
 * Whatever a package publishes under `dist/` can move or disappear in a minor
 * release. Every form that names a module is read, `import()` and
 * `import("…")` types included, which `no-restricted-imports` leaves out.
 */
export const noPackageInternals = defineRule({
  create: (context) => {
    const check = (source: ESTree.Node | null) => {
      if (
        source &&
        isStringLiteral(source) &&
        PACKAGE_DIST.test(source.value)
      ) {
        context.report({
          data: { path: source.value },
          messageId: "internal",
          node: source,
        });
      }
    };

    return {
      ExportAllDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ImportDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source),
    };
  },
  meta: {
    docs: {
      description: "Disallow importing a module under a package's `dist/`.",
    },
    messages: {
      internal:
        "`{{path}}` is internal to its package. Use the package's public API, or change the design to what that API allows. See the coding-standards skill.",
    },
    type: "problem",
  },
});
