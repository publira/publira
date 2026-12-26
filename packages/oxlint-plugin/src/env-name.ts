import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

import { isStringLiteral } from "./string-literal.ts";

/** Names a runtime, a framework, or an SDK documents and looks up itself. */
const OUTSIDE_NAMES = new Set([
  "AWS_ACCESS_KEY_ID",
  "AWS_REGION",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "CI",
  "HOSTNAME",
  "NEXT_PHASE",
  "NEXT_RUNTIME",
  "NODE_ENV",
  "PATH",
  "PORT",
]);

const OUTSIDE_PREFIXES = [
  "__NEXT_",
  "GITHUB_",
  "NEXT_PRIVATE_",
  "OTEL_",
  "PLAYWRIGHT_",
  "PNCH_",
];

const isKnownName = (name: string): boolean =>
  name.startsWith("PUBLIRA_") ||
  OUTSIDE_NAMES.has(name) ||
  OUTSIDE_PREFIXES.some((prefix) => name.startsWith(prefix));

const isProcessEnv = (node: ESTree.Node | null): boolean =>
  node?.type === "MemberExpression" &&
  node.object.type === "Identifier" &&
  node.object.name === "process" &&
  node.property.type === "Identifier" &&
  node.property.name === "env";

/** The name {@link key} spells, or `null` for one only known at run time. */
const spelledName = (key: ESTree.Node, computed: boolean): string | null => {
  if (key.type === "Identifier") {
    return computed ? null : key.name;
  }

  return isStringLiteral(key) ? key.value : null;
};

/**
 * Turbo hides from the dev servers every name `turbo.jsonc` does not list, so
 * a name of this repository's own without the prefix reads as unset there. A
 * name held in a constant is not followed.
 */
export const envName = defineRule({
  create: (context) => {
    const check = (key: ESTree.Node, computed: boolean) => {
      const name = spelledName(key, computed);

      if (name && !isKnownName(name)) {
        context.report({ data: { name }, messageId: "name", node: key });
      }
    };

    return {
      MemberExpression: (node) => {
        if (isProcessEnv(node.object)) {
          check(node.property, node.computed);
        }
      },
      VariableDeclarator: (node) => {
        if (node.id.type !== "ObjectPattern" || !isProcessEnv(node.init)) {
          return;
        }

        for (const property of node.id.properties) {
          if (property.type === "Property") {
            check(property.key, property.computed);
          }
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Require a `process.env` name to be `PUBLIRA_*` unless an outside program looks it up itself.",
    },
    messages: {
      name: "`{{name}}` is read by this repository's code alone, so it is named `PUBLIRA_*`. A name an outside program documents and looks up itself is added to the list in packages/oxlint-plugin/src/env-name.ts. See the coding-standards skill.",
    },
    type: "problem",
  },
});
