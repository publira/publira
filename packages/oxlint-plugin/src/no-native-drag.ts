import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

/** `draggable={false}` turns the native behaviour off rather than using it. */
const isFalse = (value: ESTree.JSXAttributeValue | null): boolean =>
  value?.type === "JSXExpressionContainer" &&
  value.expression.type === "Literal" &&
  value.expression.value === false;

/**
 * Native drag and drop fires no event from a touch screen and has no keyboard
 * equivalent. `onDragOver` and `onDrop` stay allowed: they are how a browser
 * reports a file dropped on the page.
 */
export const noNativeDrag = defineRule({
  create: (context) => ({
    JSXAttribute: (node) => {
      const { name } = node.name;

      if (
        name === "onDragStart" ||
        (name === "draggable" && !isFalse(node.value))
      ) {
        context.report({ data: { name }, messageId: "drag", node });
      }
    },
  }),
  meta: {
    docs: {
      description: "Disallow native HTML5 drag and drop of an element.",
    },
    messages: {
      drag: "`{{name}}` cannot be used from a touch screen or a keyboard. Build a reorderable list on dnd-kit. See apps/AGENTS.md.",
    },
    type: "problem",
  },
});
