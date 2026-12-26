import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

import { isStringLiteral } from "./string-literal.ts";

const TEST_FUNCTIONS = new Set(["describe", "it", "test"]);

const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** Whether the callee is `it`, or built from it: `it.skip`, `it.each(…)`. */
const isTestFunction = (callee: ESTree.Node): boolean => {
  let current = callee;

  for (;;) {
    if (current.type === "MemberExpression") {
      current = current.object;
    } else if (current.type === "CallExpression") {
      current = current.callee;
    } else {
      return current.type === "Identifier" && TEST_FUNCTIONS.has(current.name);
    }
  }
};

const labelText = (label: ESTree.Node | undefined): string => {
  if (label?.type === "TemplateLiteral") {
    return label.quasis.map((quasi) => quasi.value.raw).join("");
  }

  return label && isStringLiteral(label) ? label.value : "";
};

export const englishTestLabel = defineRule({
  create: (context) => ({
    CallExpression: (node) => {
      const [label] = node.arguments;

      if (label && CJK.test(labelText(label)) && isTestFunction(node.callee)) {
        context.report({ messageId: "label", node: label });
      }
    },
  }),
  meta: {
    docs: {
      description: "Require the label of a test to be written in English.",
    },
    messages: {
      label:
        "Write the label in English. Text under test belongs in the test's body. See AGENTS.md.",
    },
    type: "problem",
  },
});
