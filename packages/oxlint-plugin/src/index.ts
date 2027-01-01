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
import { englishTestLabel } from "./english-test-label.ts";
import { envName } from "./env-name.ts";
import { layoutName } from "./layout-name.ts";
import { literalMessageKey } from "./literal-message-key.ts";
import { noDerivedRpcMessage } from "./no-derived-rpc-message.ts";
import { noInstantFalse } from "./no-instant-false.ts";
import { noJsxSvg } from "./no-jsx-svg.ts";
import { noMessageAccessorParameter } from "./no-message-accessor-parameter.ts";
import { noNativeDrag } from "./no-native-drag.ts";
import { noPackageInternals } from "./no-package-internals.ts";
import { noPrivateCacheProfile } from "./no-private-cache-profile.ts";
import { noTemplateImport } from "./no-template-import.ts";
import { noThrowInUseCache } from "./no-throw-in-use-cache.ts";
import { stableImportName } from "./stable-import-name.ts";

export default definePlugin({
  meta: { name: "publira" },
  rules: {
    "design-tokens": designTokens,
    "dynamic-segment-name": dynamicSegmentName,
    "english-test-label": englishTestLabel,
    "env-name": envName,
    "layout-name": layoutName,
    "literal-message-key": literalMessageKey,
    "no-derived-rpc-message": noDerivedRpcMessage,
    "no-instant-false": noInstantFalse,
    "no-jsx-svg": noJsxSvg,
    "no-message-accessor-parameter": noMessageAccessorParameter,
    "no-native-drag": noNativeDrag,
    "no-package-internals": noPackageInternals,
    "no-private-cache-profile": noPrivateCacheProfile,
    "no-template-import": noTemplateImport,
    "no-throw-in-use-cache": noThrowInUseCache,
    "stable-import-name": stableImportName,
  },
});
