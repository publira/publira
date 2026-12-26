import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

import { appRouteSegments } from "./app-route.ts";

/**
 * The name of the layout that governs {@link segments}, or `null` under a
 * dynamic segment below a static one, which the convention gives no name.
 */
const layoutNameOf = (segments: string[]): string | null => {
  if (segments.every((segment) => segment.startsWith("["))) {
    return "RootLayout";
  }

  const own = segments.at(-1) ?? "";

  if (own.startsWith("[")) {
    return null;
  }

  const words = own.match(/[a-z0-9]+/giu) ?? [];

  return `${words
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join("")}Layout`;
};

const exportedName = (
  declaration: ESTree.ExportDefaultDeclaration["declaration"]
): string | null => {
  if (declaration.type === "Identifier") {
    return declaration.name;
  }

  return declaration.type === "FunctionDeclaration"
    ? (declaration.id?.name ?? null)
    : null;
};

export const layoutName = defineRule({
  create: (context) => ({
    ExportDefaultDeclaration: (node) => {
      const segments = appRouteSegments(context.filename);

      if (!segments || !context.filename.endsWith("/layout.tsx")) {
        return;
      }

      const expected = layoutNameOf(segments);

      if (expected && exportedName(node.declaration) !== expected) {
        context.report({ data: { expected }, messageId: "name", node });
      }
    },
  }),
  meta: {
    docs: {
      description:
        "Require the default export of a `layout.tsx` to be named after its segment or route group.",
    },
    messages: {
      name: "Name this layout `{{expected}}`, after the segment it governs. See apps/AGENTS.md.",
    },
    type: "problem",
  },
});
