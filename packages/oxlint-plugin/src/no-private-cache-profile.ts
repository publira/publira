import { defineRule } from "@oxlint/plugins";

import { cacheDirectiveAt } from "./use-cache.ts";

/**
 * No server keeps a private entry, so `stale` alone bounds its age, and every
 * built-in profile has the same five-minute one: a name says nothing about how
 * old the entry may get.
 */
export const noPrivateCacheProfile = defineRule({
  create: (context) => ({
    CallExpression: (node) => {
      const [profile] = node.arguments;

      if (
        node.callee.type === "Identifier" &&
        node.callee.name === "cacheLife" &&
        profile?.type === "Literal" &&
        cacheDirectiveAt(node) === "use cache: private"
      ) {
        context.report({ messageId: "profile", node: profile });
      }
    },
  }),
  meta: {
    docs: {
      description:
        'Disallow `cacheLife` with a named profile inside a `"use cache: private"` function.',
    },
    messages: {
      profile:
        "Only `stale` bounds the age of a private entry, and every named profile has the same one. Declare it as a number, `cacheLife({ stale: 60 })`. See apps/AGENTS.md.",
    },
    type: "problem",
  },
});
