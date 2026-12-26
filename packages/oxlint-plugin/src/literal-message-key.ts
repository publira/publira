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
 * A key that is not written out where it is resolved is missed by whatever
 * reads the source for the strings a screen uses.
 */
export const literalMessageKey = defineRule({
  create: (context) => ({
    CallExpression: (node) => {
      const [key] = node.arguments;

      if (
        node.callee.type === "Identifier" &&
        node.callee.name === "t" &&
        key &&
        !isStringLiteral(key)
      ) {
        context.report({ messageId: "key", node: key });
      }
    },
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
        "Require the catalog key of `<Message>`, `<ClientMessage>`, and `t(…)` to be a string literal.",
    },
    messages: {
      key: "Spell the catalog key out here, and choose between resolved messages instead of between keys. See apps/AGENTS.md.",
    },
    type: "problem",
  },
});
