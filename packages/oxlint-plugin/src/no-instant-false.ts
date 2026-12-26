import { defineRule } from "@oxlint/plugins";

/** `export const instant = false` takes the static-shell validation off. */
export const noInstantFalse = defineRule({
  create: (context) => ({
    ExportNamedDeclaration: (node) => {
      if (node.declaration?.type !== "VariableDeclaration") {
        return;
      }

      for (const declarator of node.declaration.declarations) {
        if (
          declarator.id.type === "Identifier" &&
          declarator.id.name === "instant" &&
          declarator.init?.type === "Literal" &&
          declarator.init.value === false
        ) {
          context.report({ messageId: "instant", node: declarator });
        }
      }
    },
  }),
  meta: {
    docs: {
      description: "Disallow `export const instant = false` in a segment.",
    },
    messages: {
      instant:
        "`instant = false` opts the segment out of the static-shell validation. Move the blocking read inside `<Suspense>` instead. See apps/AGENTS.md.",
    },
    type: "problem",
  },
});
