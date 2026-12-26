import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

import { isStringLiteral } from "./string-literal.ts";

/** The components of the web apps that resolve one catalog key. */
const MESSAGE_COMPONENTS = new Set(["ClientMessage", "Message"]);

const isSpelledOut = (value: ESTree.JSXAttributeValue): boolean =>
  isStringLiteral(
    value.type === "JSXExpressionContainer" ? value.expression : value
  );

/**
 * A key that is not written out where it is rendered is missed by whatever
 * reads the source for the strings a screen uses.
 */
export const literalMessageKey = defineRule({
  create: (context) => ({
    JSXOpeningElement: (node) => {
      if (
        node.name.type !== "JSXIdentifier" ||
        !MESSAGE_COMPONENTS.has(node.name.name)
      ) {
        return;
      }

      for (const attribute of node.attributes) {
        if (
          attribute.type === "JSXAttribute" &&
          attribute.name.name === "message" &&
          attribute.value &&
          !isSpelledOut(attribute.value)
        ) {
          context.report({ messageId: "key", node: attribute });
        }
      }
    },
  }),
  meta: {
    docs: {
      description:
        "Require the `message` of `<Message>` and `<ClientMessage>` to be a string literal.",
    },
    messages: {
      key: "Spell the catalog key out here, and render one element per branch instead of choosing a key. See apps/AGENTS.md.",
    },
    type: "problem",
  },
});
