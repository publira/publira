import { defineRule } from "@oxlint/plugins";

/**
 * Icons come from `@publira/icons`, and `packages/icons` is the only place a
 * raw `<svg>` normally lives. A hand-written one elsewhere draws an icon the
 * set does not know about, at a stroke and a size the set does not hold it to,
 * and `no-restricted-imports` cannot see it: the `lucide-react` import it
 * refuses is not there to refuse.
 *
 * The places allowed one are `oxlint.config.ts` overrides, each with the
 * reason nothing in the icon set will do.
 */
export const noJsxSvg = defineRule({
  create: (context) => ({
    JSXOpeningElement: (node) => {
      if (node.name.type === "JSXIdentifier" && node.name.name === "svg") {
        context.report({ messageId: "svg", node });
      }
    },
  }),
  meta: {
    docs: {
      description:
        "Disallow an `<svg>` element in JSX outside the icon set and its documented exceptions.",
    },
    messages: {
      svg: "Use an icon from @publira/icons instead of writing <svg> in JSX. See apps/AGENTS.md.",
    },
    type: "problem",
  },
});
