/**
 * The repository's own oxlint rules, loaded by `oxlint.config.ts` as the
 * `publira` plugin, so `pnpm check` runs them beside every other rule and an
 * editor with the oxc extension reports them as they are typed.
 *
 * Both read the AST rather than the text: markup inside a string or a comment
 * is not an element, and a comment that mentions a class does not use it.
 */

import type { Context, ESTree } from "@oxlint/plugins";
import { definePlugin, defineRule } from "@oxlint/plugins";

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

const REPLACED = "`{{match}}` is not a class this design uses.";

/** Why each class is gone, and what stands in for it. */
const MESSAGES = {
  eyebrow: `${REPLACED} The brief has no all-caps eyebrow: a label appears only when the content underneath needs the distinction, and it is set in sentence case.`,
  monospace: `${REPLACED} The console has one typeface for its data. \`font-mono\` belongs on a \`<code>\` or \`<pre>\` element; an identifier is set in the sans face with \`tabular-nums\`, beside a copy control where the exact value matters (\`Identifier\` in @publira/ui-components).`,
  radius: `${REPLACED} Two radii only: \`rounded-control\` for inputs, buttons and chips, \`rounded-surface\` for artwork and floating layers, beside \`rounded-full\` for a circle or a pill and \`rounded-none\`. An in-flow surface such as a card or a table has none.`,
  shadow: `${REPLACED} One shadow, on floating layers only: \`shadow-floating\`. An in-flow surface is separated from the page by a hairline or by a step from \`background\` to \`card\`.`,
  tracking: `${REPLACED} Letter-spacing is the type scale's decision, not a screen's. Drop the tracking rather than tuning it per screen.`,
};

interface Banned {
  /** The classes {@link pattern} matches that this design does use. */
  allowed?: ReadonlySet<string>;
  messageId: keyof typeof MESSAGES;
  pattern: RegExp;
}

/**
 * The radius, shadow, and letter-spacing patterns match every class of the
 * utility, and `allowed` holds the ones the design has, so a step Tailwind adds
 * later is refused without a change here. Each matches a whole class, behind a
 * variant's colon or not: `transition-shadow`, `--shadow-floating`, and a
 * module path such as `./rounded-box` hold the same words and are none of them.
 */
const BANNED: Banned[] = [
  {
    allowed: new Set([
      "rounded-control",
      "rounded-full",
      "rounded-none",
      "rounded-surface",
    ]),
    messageId: "radius",
    pattern: /(?<![\w\-./@#])rounded(?:-[^\s"'`$!]*|(?=[\s"'`!]|$))/gu,
  },
  {
    allowed: new Set(["shadow-floating", "shadow-none"]),
    messageId: "shadow",
    pattern:
      /(?<![\w\-./@#])(?:(?:drop|inset|text)-)?shadow(?:-[^\s"'`$!]*|(?=[\s"'`!]|$))/gu,
  },
  { messageId: "eyebrow", pattern: /\buppercase\b/gu },
  {
    messageId: "tracking",
    pattern: /(?<![\w\-./@#])-?tracking-[^\s"'`$!]*/gu,
  },
];

const MONOSPACE: Banned = {
  messageId: "monospace",
  pattern: /\bfont-mono\b/gu,
};

/** The elements whose content is code, and may therefore be set in that face. */
const CODE_ELEMENTS = new Set(["code", "pre"]);

/**
 * Whether {@link node} is part of the attributes of a `<code>` or `<pre>`
 * element: written into its `className` directly, through `cn()`, or through a
 * template literal.
 *
 * The walk stops at the first element it meets. An opening element is the one
 * the class is written on; a whole element or a fragment means the text sits in
 * some element's children instead, where it styles nothing.
 */
const isOnCodeElement = (node: ESTree.Node): boolean => {
  for (
    let current: ESTree.Node | null = node.parent;
    current;
    current = current.parent
  ) {
    if (current.type === "JSXOpeningElement") {
      return (
        current.name.type === "JSXIdentifier" &&
        CODE_ELEMENTS.has(current.name.name)
      );
    }

    if (current.type === "JSXElement" || current.type === "JSXFragment") {
      return false;
    }
  }

  return false;
};

const isStringLiteral = (node: ESTree.Node): node is ESTree.StringLiteral =>
  node.type === "Literal" && typeof node.value === "string";

/**
 * Reports every match of {@link banned} that it does not allow in the source text of {@link node}, at
 * the class itself rather than the whole string, so a long `className` points
 * at the word to change.
 */
const reportMatches = (
  context: Context,
  node: ESTree.Node,
  banned: Banned
): void => {
  const { sourceCode } = context;

  for (const match of sourceCode.getText(node).matchAll(banned.pattern)) {
    if (banned.allowed?.has(match[0])) {
      continue;
    }

    const start = node.start + match.index;

    context.report({
      data: { match: match[0] },
      loc: {
        end: sourceCode.getLocFromIndex(start + match[0].length),
        start: sourceCode.getLocFromIndex(start),
      },
      messageId: banned.messageId,
    });
  }
};

const inspect = (context: Context, node: ESTree.Node): void => {
  for (const banned of BANNED) {
    reportMatches(context, node, banned);
  }

  if (!isOnCodeElement(node)) {
    reportMatches(context, node, MONOSPACE);
  }
};

/**
 * Fail on the utility classes the design brief replaced: it pins two radii
 * (`rounded-control`, `rounded-surface`) and one shadow (`shadow-floating`),
 * and rejects per-screen letter-spacing, the all-caps eyebrow, and the
 * monospace face for small data. Each is a one-line reach a reviewer does not
 * reliably catch, since the markup looks fine on its own, so every string and
 * template literal is checked.
 *
 * `font-mono` is allowed where the element says the text is code, because the
 * face is what makes source readable.
 */
export const designTokens = defineRule({
  create: (context) => ({
    Literal: (node) => {
      if (isStringLiteral(node)) {
        inspect(context, node);
      }
    },
    TemplateElement: (node) => {
      inspect(context, node);
    },
  }),
  meta: {
    docs: {
      description:
        "Disallow the radius, shadow, letter-spacing, case, and face utility classes the design brief replaced.",
    },
    messages: MESSAGES,
    type: "problem",
  },
});

export default definePlugin({
  meta: { name: "publira" },
  rules: {
    "design-tokens": designTokens,
    "no-jsx-svg": noJsxSvg,
  },
});
