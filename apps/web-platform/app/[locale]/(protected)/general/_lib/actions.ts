"use server";

import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { isValidTimeZone } from "@publira/utils";
import { toFieldErrors, toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import { withPlatformSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { helpLinkPolicyFormSchema } from "#lib/help-link-policy";
import {
  HELP_LINK_CUSTOM_BASE_URL_ERROR,
  HELP_LINK_FIELD_NAMES,
} from "#lib/help-link-policy-shared";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import {
  platformSettingsCacheTag,
  updatePlatformDefaultCurrency,
  updatePlatformDefaultLocale,
  updatePlatformDefaultTimezone,
  updatePlatformHelpLinkPolicy,
} from "#lib/platform-settings";
import { platformSetupStatusCacheTag } from "#lib/setup-status";

export type PlatformDefaultTimezoneActionState =
  | { defaultTimezone: string; message: string; ok: true }
  | { message: string; ok: false }
  | null;

const loadActionCatalog = async () => {
  const locale = await getPlatformLocale();
  const t = await getMessagesFor(locale);

  return { locale, t };
};

/**
 * The Go server validates against the IANA tzdata it embeds
 * (`server/internal/tenanttz`) and stays the authority; this only gives the
 * operator immediate feedback instead of a round trip.
 */
const platformDefaultTimezoneSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);
  const required = t("platform.settings.validation.timezone_required");

  return z.object({
    defaultTimezone: z
      .string({ error: required })
      .trim()
      .min(1, required)
      .refine(isValidTimeZone, {
        error: t("platform.settings.validation.timezone_invalid"),
      }),
  });
};

/**
 * The Go server validates against the supported locale list
 * (`server/internal/locale`) and stays the authority; this only gives the
 * operator immediate feedback instead of a round trip.
 */
const platformDefaultLocaleSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    defaultLocale: z.enum(getLocales(), {
      error: t("platform.settings.validation.locale_required"),
    }),
  });
};

/**
 * The Go server checks the code against its ISO 4217 table and stays the
 * authority; this only refuses what is not a code at all, which the list
 * never offers.
 */
const platformDefaultCurrencySchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);
  const required = t("platform.settings.validation.currency_required");

  return z.object({
    defaultCurrency: z
      .string({ error: required })
      .trim()
      .regex(/^[A-Z]{3}$/u, required),
  });
};

export const updatePlatformDefaultTimezoneAction = async (
  _prevState: PlatformDefaultTimezoneActionState,
  formData: FormData
): Promise<PlatformDefaultTimezoneActionState> => {
  await assertSameOrigin();
  const { locale, t } = await loadActionCatalog();
  const schema = await platformDefaultTimezoneSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      defaultTimezone: { kind: "value", name: "default_timezone" },
    })
  );

  if (!parsed.success) {
    // One control, so the field message is the form message.
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    updatePlatformDefaultTimezone(parsed.data.defaultTimezone, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The settings screen and the console's timestamps read the zone from entries
  // every operator shares, so without this all of them would keep being served
  // the previous one until `SHARED_READ_CACHE_LIFE` has it refetched.
  updateTag(platformSettingsCacheTag);
  updateTag(platformAuditLogsCacheTag);

  return {
    defaultTimezone: result.defaultTimezone,
    message: t("platform.settings.default_timezone_saved"),
    ok: true,
  };
};

export const updatePlatformDefaultLocaleAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, t } = await loadActionCatalog();
  const schema = await platformDefaultLocaleSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      defaultLocale: { kind: "value", name: "default_locale" },
    })
  );

  if (!parsed.success) {
    // One control, so the field message is the form message.
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    updatePlatformDefaultLocale(parsed.data.defaultLocale, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The settings screen reads the language from an entry every operator shares,
  // so without this all of them would keep being served the previous one until
  // `SHARED_READ_CACHE_LIFE` has it refetched. The setup status, which the
  // cookie-less `getPlatformLocale()` reads, reports the language too.
  updateTag(platformSettingsCacheTag);
  updateTag(platformSetupStatusCacheTag);
  updateTag(platformAuditLogsCacheTag);

  return {
    message: t("platform.settings.default_locale_saved"),
    ok: true,
  };
};

export const updatePlatformDefaultCurrencyAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, t } = await loadActionCatalog();
  const schema = await platformDefaultCurrencySchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      defaultCurrency: { kind: "value", name: "default_currency" },
    })
  );

  if (!parsed.success) {
    // One control, so the field message is the form message.
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    updatePlatformDefaultCurrency(parsed.data.defaultCurrency, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(platformSettingsCacheTag);
  updateTag(platformAuditLogsCacheTag);

  return {
    message: t("platform.settings.default_currency_saved"),
    ok: true,
  };
};

export const updatePlatformHelpLinkPolicyAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, t } = await loadActionCatalog();
  const schema = await helpLinkPolicyFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      helpLinkCustomBaseUrl: {
        kind: "value",
        name: HELP_LINK_FIELD_NAMES.customBaseUrl,
      },
      helpLinkMode: { kind: "value", name: HELP_LINK_FIELD_NAMES.mode },
    })
  );

  if (!parsed.success) {
    return {
      fieldErrors: toFieldErrors(parsed.error),
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  // The form always posts a mode, so one missing is a request the form did
  // not build, and there is nothing to save.
  if (parsed.data === undefined) {
    return {
      message: t("platform.help_links.validation.mode_required"),
      ok: false,
    };
  }

  const helpLinkPolicy = parsed.data;

  const result = await withPlatformSessionReauth(() =>
    updatePlatformHelpLinkPolicy(helpLinkPolicy, locale)
  );

  if (!result.ok) {
    return {
      fieldErrors:
        result.customBaseUrlError === undefined
          ? undefined
          : { [HELP_LINK_CUSTOM_BASE_URL_ERROR]: result.customBaseUrlError },
      message: result.message,
      ok: false,
    };
  }

  updateTag(platformSettingsCacheTag);
  updateTag(platformAuditLogsCacheTag);

  return {
    message: t("platform.settings.help_links_saved"),
    ok: true,
  };
};
