"use server";

import type { Locale } from "@publira/i18n";
import {
  getLocales,
  LOCALE_COOKIE_NAME,
  parseLocaleCookie,
} from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { isValidTimeZone } from "@publira/utils";
import { toFieldErrors, toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import {
  emailFormSchema,
  newPasswordFormSchema,
  passwordFormSchema,
} from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { requiredTrimmedString } from "#lib/form-schemas";
import { helpLinkPolicyFormSchema } from "#lib/help-link-policy";
import {
  HELP_LINK_CUSTOM_BASE_URL_ERROR,
  HELP_LINK_FIELD_NAMES,
} from "#lib/help-link-policy-shared";
import { getInitialLocaleCandidate } from "#lib/initial-locale";
import { getMessagesFor } from "#lib/messages";
import { platformSettingsCacheTag } from "#lib/platform-settings";
import { createInitialUser } from "#lib/setup";
import { platformSetupStatusCacheTag } from "#lib/setup-status";

/**
 * The chosen locale is checked against the supported list here as well as on
 * the server: `Accept-Language` only seeded the selector, and a hand-built
 * request can name any code at all.
 *
 * The currency is checked only for its shape; the server knows which codes
 * name a currency. A form whose currency field is locked posts none, which
 * keeps the stored one, so an absent field passes and an empty choice does not.
 *
 * The time zone field always posts a zone, the browser's or `UTC`, so one that
 * is missing or that the runtime cannot resolve is refused here rather than
 * left for the server to keep the stored one.
 */
const setupFormSchema = async (locale: Locale) => {
  const [t, confirmPassword, email, password] = await Promise.all([
    getMessagesFor(locale),
    passwordFormSchema(locale),
    emailFormSchema(locale),
    newPasswordFormSchema(locale),
  ]);

  return z
    .object({
      confirmPassword,
      email,
      password,
      defaultCurrency: z
        .string()
        .trim()
        .regex(
          /^[A-Z]{3}$/u,
          t("platform.auth.setup.validation.currency_required")
        )
        .optional(),
      defaultLocale: z.enum(getLocales(), {
        error: t("platform.auth.setup.validation.locale_required"),
      }),
      defaultTimezone: z
        .string({
          error: t("platform.auth.setup.validation.timezone_required"),
        })
        .trim()
        .min(1, t("platform.auth.setup.validation.timezone_required"))
        .refine(isValidTimeZone, {
          error: t("platform.auth.setup.validation.timezone_invalid"),
        }),
      name: requiredTrimmedString(
        t("platform.auth.setup.validation.name_required")
      ),
    })
    .refine((value) => value.password === value.confirmPassword, {
      error: t("platform.auth.setup.validation.password_mismatch"),
      path: ["confirmPassword"],
    });
};

/**
 * The locale the screen this was submitted from rendered in, so the failure
 * copy comes back in the same language. With no default saved yet, `proxy.ts`
 * routed that screen on a supported `publira_locale` cookie and then on
 * `Accept-Language`, and this reads the same two in the same order. Not
 * `getPlatformLocale()`: it falls back to the last default this process
 * confirmed, which outlives a platform emptied back to before setup.
 */
const resolveSetupScreenLocale = async (): Promise<Locale> => {
  const cookieStore = await cookies();

  return (
    parseLocaleCookie(cookieStore.get(LOCALE_COOKIE_NAME)?.value) ??
    getInitialLocaleCandidate()
  );
};

export const setupAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await resolveSetupScreenLocale();

  const [schema, helpLinkSchema] = await Promise.all([
    setupFormSchema(locale),
    helpLinkPolicyFormSchema(locale),
  ]);

  // Parsed on its own so a refused base can be placed beside its field; a
  // form whose Help links fields are read-only posts neither, which keeps the
  // stored policy.
  const parsedHelpLink = helpLinkSchema.safeParse(
    toFormDataInput(formData, {
      helpLinkCustomBaseUrl: {
        kind: "value",
        name: HELP_LINK_FIELD_NAMES.customBaseUrl,
      },
      helpLinkMode: { kind: "value", name: HELP_LINK_FIELD_NAMES.mode },
    })
  );

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      confirmPassword: "value",
      defaultCurrency: { kind: "value", name: "default_currency" },
      defaultLocale: { kind: "value", name: "default_locale" },
      defaultTimezone: { kind: "value", name: "default_timezone" },
      email: "value",
      name: "value",
      password: "value",
    })
  );

  // A refused base is marked beside its field even when another field fails
  // too, so one submission shows every field the operator still has to fix.
  if (!parsed.success) {
    return {
      fieldErrors: parsedHelpLink.success
        ? undefined
        : toFieldErrors(parsedHelpLink.error),
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  if (!parsedHelpLink.success) {
    return {
      fieldErrors: toFieldErrors(parsedHelpLink.error),
      message: toFormErrorMessage(parsedHelpLink.error, { locale }),
      ok: false,
    };
  }

  const {
    defaultCurrency,
    defaultLocale,
    defaultTimezone,
    email,
    name,
    password,
  } = parsed.data;

  const result = await createInitialUser({
    defaultCurrency,
    defaultLocale,
    defaultTimezone,
    email,
    locale,
    name,
    password,
    helpLinkPolicy: parsedHelpLink.data,
  });

  if (!result.ok) {
    if (result.alreadyCompleted) {
      updateTag(platformSetupStatusCacheTag);
      redirect("/login");
    }

    return {
      fieldErrors:
        result.helpLinkCustomBaseUrlError === undefined
          ? undefined
          : {
              [HELP_LINK_CUSTOM_BASE_URL_ERROR]:
                result.helpLinkCustomBaseUrlError,
            },
      message: result.message,
      ok: false,
    };
  }

  updateTag(platformSetupStatusCacheTag);
  // The setup screen read the stored currency through the settings tag, and
  // the General settings screen reads the rest of what was just saved there.
  updateTag(platformSettingsCacheTag);
  redirect("/login?setup=done");
};
