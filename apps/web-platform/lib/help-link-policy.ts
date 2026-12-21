import { HelpLinkMode as HelpLinkModeMessage } from "@publira/api-client/platform/settings";
import type { HelpLinkPolicy as HelpLinkPolicyMessage } from "@publira/api-client/platform/types";
import type { Locale } from "@publira/i18n";
import { z } from "zod";

import type { HelpLinkMode, HelpLinkPolicy } from "./help-link-policy-shared";
import { helpLinkModes } from "./help-link-policy-shared";
import { getMessagesFor } from "./messages";

/**
 * The field a refused custom base is named by in the server's
 * `google.rpc.BadRequest`.
 */
export const HELP_LINK_CUSTOM_BASE_URL_VIOLATION =
  "help_link_policy.custom_base_url";

/** The `HelpLinkPolicy` fields {@link toHelpLinkPolicy} reads. */
type RawHelpLinkPolicy = Pick<HelpLinkPolicyMessage, "customBaseUrl" | "mode">;

const MODE_FROM_MESSAGE: ReadonlyMap<HelpLinkModeMessage, HelpLinkMode> =
  new Map([
    [HelpLinkModeMessage.OFFICIAL, "official"],
    [HelpLinkModeMessage.CUSTOM, "custom"],
    [HelpLinkModeMessage.DISABLED, "disabled"],
  ]);

const MODE_TO_MESSAGE: Readonly<Record<HelpLinkMode, HelpLinkModeMessage>> = {
  custom: HelpLinkModeMessage.CUSTOM,
  disabled: HelpLinkModeMessage.DISABLED,
  official: HelpLinkModeMessage.OFFICIAL,
};

/**
 * The policy a response carries, or `undefined` when it carries none or a mode
 * this build does not know: a screen that started on a guess would save it over
 * the stored choice.
 */
export const toHelpLinkPolicy = (
  raw: RawHelpLinkPolicy | undefined
): HelpLinkPolicy | undefined => {
  const mode = raw === undefined ? undefined : MODE_FROM_MESSAGE.get(raw.mode);

  if (mode === undefined) {
    return undefined;
  }

  return {
    customBaseUrl: mode === "custom" ? (raw?.customBaseUrl.trim() ?? "") : "",
    mode,
  };
};

/** The policy as `UpdatePlatformSettings` and `CreateInitialUser` take it. */
export const toHelpLinkPolicyMessage = (policy: HelpLinkPolicy) => ({
  customBaseUrl: policy.mode === "custom" ? policy.customBaseUrl : "",
  mode: MODE_TO_MESSAGE[policy.mode],
});

/**
 * The longest base the server keeps (`maxHelpLinkBaseURLLength` in
 * `server/internal/platformconfig`).
 */
const MAX_BASE_URL_LENGTH = 2048;

/**
 * Whether `value` is a base the server would keep: a path on this host, or an
 * absolute http or https URL with a host and no credentials, and neither with
 * a query, a fragment, whitespace, or a backslash. The server stays the
 * authority; this gives the operator the answer without a round trip.
 */
const isHelpLinkBaseUrl = (value: string): boolean => {
  if (value.length > MAX_BASE_URL_LENGTH || /[\s\p{Cc}\\?#]/u.test(value)) {
    return false;
  }

  if (value.startsWith("/")) {
    return !value.startsWith("//");
  }

  if (!URL.canParse(value)) {
    return false;
  }

  const url = new URL(value);

  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.hostname !== "" &&
    url.username === "" &&
    url.password === ""
  );
};

/**
 * The Help links fields of a form, as `toFormDataInput` reads them under
 * `helpLinkMode` and `helpLinkCustomBaseUrl`, parsed into the policy to save.
 *
 * The base is read only in the Custom URL mode, so one left in the field from
 * before the operator chose another mode is not sent, which the server would
 * refuse. Both fields absent parse to `undefined`, which keeps the stored
 * policy: a form whose Help links fields are disabled posts neither.
 */
export const helpLinkPolicyFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);
  const baseInvalid = t("platform.help_links.custom_base_url_invalid");

  return z
    .object({
      helpLinkCustomBaseUrl: z.string().trim().optional(),
      helpLinkMode: z
        .enum(helpLinkModes, {
          error: t("platform.help_links.mode_required"),
        })
        .optional(),
    })
    .superRefine((value, context) => {
      if (value.helpLinkMode !== "custom") {
        return;
      }

      if (!value.helpLinkCustomBaseUrl) {
        context.addIssue({
          code: "custom",
          message: t("platform.help_links.custom_base_url_required"),
          path: ["helpLinkCustomBaseUrl"],
        });
      } else if (!isHelpLinkBaseUrl(value.helpLinkCustomBaseUrl)) {
        context.addIssue({
          code: "custom",
          message: baseInvalid,
          path: ["helpLinkCustomBaseUrl"],
        });
      }
    })
    .transform(
      ({ helpLinkCustomBaseUrl, helpLinkMode }): HelpLinkPolicy | undefined =>
        helpLinkMode === undefined
          ? undefined
          : {
              customBaseUrl:
                helpLinkMode === "custom" ? (helpLinkCustomBaseUrl ?? "") : "",
              mode: helpLinkMode,
            }
    );
};
