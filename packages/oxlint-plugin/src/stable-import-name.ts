import { defineRule } from "@oxlint/plugins";

const PREFIX = "unstable_";

/** With the stable name in the import, a library's rename changes one line. */
export const stableImportName = defineRule({
  create: (context) => ({
    ImportSpecifier: (node) => {
      if (
        node.imported.type === "Identifier" &&
        node.imported.name.startsWith(PREFIX) &&
        node.local.name === node.imported.name
      ) {
        const { name } = node.imported;

        context.report({
          data: { name, stable: name.slice(PREFIX.length) },
          messageId: "unstable",
          node,
        });
      }
    },
  }),
  meta: {
    docs: {
      description:
        "Require an `unstable_` API to be imported under its stable name.",
    },
    messages: {
      unstable:
        "Import it as `{{name}} as {{stable}}`, and call it by that name. See the coding-standards skill.",
    },
    type: "problem",
  },
});
