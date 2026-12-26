import { defineRule } from "@oxlint/plugins";

import { cacheDirectiveAt } from "./use-cache.ts";

/** What `next/navigation` steers the render with, each by throwing. */
const NAVIGATION_THROWS = new Set([
  "forbidden",
  "notFound",
  "permanentRedirect",
  "redirect",
  "unauthorized",
  "unstable_rethrow",
]);

const RPC_RETHROW = "rethrowUnclassifiedRpcError";

/**
 * A cache fill that throws fails the request that triggered it, and no
 * `try` / `catch` around the cached function saves it. A throw in a
 * function the cached one calls is not seen, nested in it or not.
 */
export const noThrowInUseCache = defineRule({
  create: (context) => {
    // By local name, so an app's own `redirect` is not taken for Next.js's.
    const throwing = new Set<string>();

    return {
      CallExpression: (node) => {
        if (
          node.callee.type === "Identifier" &&
          throwing.has(node.callee.name) &&
          cacheDirectiveAt(node)
        ) {
          context.report({
            data: { name: node.callee.name },
            messageId: "call",
            node,
          });
        }
      },
      ImportSpecifier: (node) => {
        if (node.imported.type !== "Identifier") {
          return;
        }

        const { name } = node.imported;

        const fromNavigation =
          node.parent.type === "ImportDeclaration" &&
          node.parent.source.value === "next/navigation";

        if (
          name === RPC_RETHROW ||
          (fromNavigation && NAVIGATION_THROWS.has(name))
        ) {
          throwing.add(node.local.name);
        }
      },
      ThrowStatement: (node) => {
        if (cacheDirectiveAt(node)) {
          context.report({ messageId: "throw", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        'Disallow a throw, and a call that throws by design, inside a `"use cache"` function.',
    },
    messages: {
      call: '`{{name}}()` throws, and a throw inside a `"use cache"` function fails the whole request. Return the outcome, and call it in the caller, outside the cache scope. See apps/AGENTS.md.',
      throw:
        'A throw inside a `"use cache"` function fails the whole request. Return the failure instead, with `cachedReadFailure` from @publira/utils/cached-read. See apps/AGENTS.md.',
    },
    type: "problem",
  },
});
