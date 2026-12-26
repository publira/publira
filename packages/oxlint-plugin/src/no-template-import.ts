import { defineRule } from "@oxlint/plugins";

export const noTemplateImport = defineRule({
  create: (context) => ({
    ImportExpression: (node) => {
      if (
        node.source.type === "TemplateLiteral" &&
        node.source.expressions.length > 0
      ) {
        context.report({ messageId: "template", node: node.source });
      }
    },
  }),
  meta: {
    docs: {
      description: "Disallow an `import()` path built from a template string.",
    },
    messages: {
      template:
        "Write one static `import()` path per module instead of building it. See apps/AGENTS.md.",
    },
    type: "problem",
  },
});
