import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import { SETTINGS_NOTICES } from "#lib/settings-notice";
import { SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";

interface ParseSettingsNoticeSearchParamsInput {
  notice?: SearchParamValue;
  provider?: SearchParamValue;
}

/**
 * The notice a redirect to a settings screen names, and the provider a
 * linked-account notice is about. Both are codes the screen words itself, so
 * anything outside its lists is no notice at all.
 */
const settingsNoticeSearchParamsSchema = z.object({
  notice: searchParamEnum(SETTINGS_NOTICES, { fallback: "" }),
  provider: searchParamEnum(SIGN_IN_PROVIDERS, { fallback: "" }),
});

export type SettingsNoticeSearchParams = z.output<
  typeof settingsNoticeSearchParamsSchema
>;

export const parseSettingsNoticeSearchParams = (
  input: ParseSettingsNoticeSearchParamsInput
): SettingsNoticeSearchParams => settingsNoticeSearchParamsSchema.parse(input);
