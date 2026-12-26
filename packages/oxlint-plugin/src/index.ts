/**
 * The repository's own oxlint rules, loaded by `oxlint.config.ts` as the
 * `publira` plugin, so `pnpm check` runs them beside every other rule and an
 * editor with the oxc extension reports them as they are typed.
 *
 * Each reads the AST rather than the text: markup inside a string or a comment
 * is not an element, and a comment that mentions a class does not use it.
 */

import { definePlugin } from "@oxlint/plugins";

import { designTokens } from "./design-tokens.ts";
import { dynamicSegmentName } from "./dynamic-segment-name.ts";
import { layoutName } from "./layout-name.ts";
import { noInstantFalse } from "./no-instant-false.ts";
import { noJsxSvg } from "./no-jsx-svg.ts";
import { noPrivateCacheProfile } from "./no-private-cache-profile.ts";
import { noThrowInUseCache } from "./no-throw-in-use-cache.ts";

export default definePlugin({
  meta: { name: "publira" },
  rules: {
    "design-tokens": designTokens,
    "dynamic-segment-name": dynamicSegmentName,
    "layout-name": layoutName,
    "no-instant-false": noInstantFalse,
    "no-jsx-svg": noJsxSvg,
    "no-private-cache-profile": noPrivateCacheProfile,
    "no-throw-in-use-cache": noThrowInUseCache,
  },
});
