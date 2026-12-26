"use server";

import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { isValidTimeZone } from "@publira/utils";
import { toFieldErrors, toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { accessTicketsCacheTag } from "#lib/access-ticket";
import { getActionLocale } from "#lib/action-messages";
import { requestAdminEmailChange } from "#lib/auth";
import { tenantIdFormSchema } from "#lib/auth-input";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { episodesCacheTag } from "#lib/episode";
import {
  checkboxOnFormSchema,
  isFormText,
  optionalRecordId,
} from "#lib/form-schemas";
import { genresCacheTag } from "#lib/genre";
import { getMessagesFor } from "#lib/messages";
import { tenantSiteCacheTag } from "#lib/public-api";
import { purchasesCacheTag } from "#lib/purchase";
import { seriesListCacheTag } from "#lib/series";
import {
  tenantSiteSettingsCacheTag,
  updateTenantSiteSettings,
} from "#lib/site-settings";
import { forgetTenantRouting } from "#lib/tenant";
import {
  tenantAgeVerificationCacheTag,
  updateTenantAgeVerification,
} from "#lib/tenant-age-verification";
import { TENANT_AGE_VERIFICATIONS } from "#lib/tenant-age-verification-shared";
import {
  tenantCommentSettingsCacheTag,
  updateTenantCommentSettings,
} from "#lib/tenant-comment-settings";
import {
  MAX_TENANT_COMMENT_AUTO_HIDE_REPORT_THRESHOLD,
  TENANT_COMMENT_MODES,
} from "#lib/tenant-comment-settings-shared";
import {
  tenantCrawlerSettingsCacheTag,
  updateTenantCrawlerSettings,
} from "#lib/tenant-crawler-settings";
import {
  crawlerPathMessage,
  MAX_CRAWLER_EXCLUDED_PATHS,
  parseCrawlerPaths,
} from "#lib/tenant-crawler-settings-shared";
import {
  tenantCreatorPageSettingsCacheTag,
  updateTenantCreatorPageSettings,
} from "#lib/tenant-creator-page-settings";
import {
  tenantEmailRejectionSettingsCacheTag,
  updateTenantEmailRejectionSettings,
} from "#lib/tenant-email-rejection-settings";
import {
  MAX_EMAIL_REJECTION_ENTRIES,
  parseEmailRejectionEntries,
} from "#lib/tenant-email-rejection-settings-shared";
import {
  tenantEpisodeReviewSettingsCacheTag,
  updateTenantEpisodeReviewSettings,
} from "#lib/tenant-episode-review-settings";
import {
  tenantLegalPagesCacheTag,
  updateTenantLegalPages,
} from "#lib/tenant-legal-pages";
import { updateTenantLocales } from "#lib/tenant-locales";
import {
  tenantSignUpSettingsCacheTag,
  updateTenantSignUpSettings,
} from "#lib/tenant-sign-up-settings";
import {
  MAX_SIGN_UP_CLOSED_MESSAGE_LENGTH,
  signUpClosedMessageLength,
} from "#lib/tenant-sign-up-settings-shared";
import {
  tenantSiteVerificationCacheTag,
  updateTenantSiteVerification,
} from "#lib/tenant-site-verification";
import type { SiteVerificationService } from "#lib/tenant-site-verification-shared";
import {
  parseSiteVerificationCode,
  siteVerificationCodeMessage,
} from "#lib/tenant-site-verification-shared";
import {
  tenantTaxSettingsCacheTag,
  updateTenantTaxSettings,
} from "#lib/tenant-tax-settings";
import {
  invoiceLegalNameProblem,
  invoiceRegistrationNumberProblem,
  MAX_INVOICE_LEGAL_NAME_LENGTH,
  MAX_INVOICE_REGISTRATION_NUMBER_LENGTH,
  ratePercentToBps,
} from "#lib/tenant-tax-settings-shared";
import { updateTenantTimezone } from "#lib/tenant-timezone";

import type {
  EmailChangeActionState,
  SiteSettingsActionState,
  TenantAgeVerificationActionState,
  TenantCommentSettingsActionState,
  TenantCrawlerSettingsActionState,
  TenantCreatorPageSettingsActionState,
  TenantEmailRejectionActionState,
  TenantEpisodeReviewSettingsActionState,
  TenantLegalPagesActionState,
  TenantLocalesActionState,
  TenantSignUpSettingsActionState,
  TenantSiteVerificationActionState,
  TenantTaxSettingsActionState,
  TenantTimezoneActionState,
} from "../settings-types";

/**
 * The Go server validates against the IANA tzdata it embeds
 * (`server/internal/tenanttz`) and stays the authority; this only gives the
 * operator immediate feedback instead of a round trip.
 */
const tenantTimezoneSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    tenantId,
    timezone: z
      .string({
        error: t("admin.settings.timezone.validation.required"),
      })
      .trim()
      .min(1, t("admin.settings.timezone.validation.required"))
      .refine(isValidTimeZone, {
        error: t("admin.settings.timezone.validation.invalid"),
      }),
  });
};

/**
 * The Go server validates against the supported locale list
 * (`server/internal/locale`) and refuses a set without the default, and stays
 * the authority; this only gives the operator immediate feedback instead of a
 * round trip. The form keeps the default's box ticked and sends it as an entry
 * of its own, so a set that leaves it out was not sent by the form.
 */
const tenantLocalesSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  return z
    .object({
      tenantId,
      defaultLocale: z.enum(getLocales(), {
        error: t("admin.settings.locales.validation.required"),
      }),
      supportedLocales: z.array(
        z.enum(getLocales(), {
          error: t("admin.settings.locales.validation.supported_invalid"),
        })
      ),
    })
    .refine((value) => value.supportedLocales.includes(value.defaultLocale), {
      error: t("admin.settings.locales.validation.default_not_offered"),
      path: ["supportedLocales"],
    });
};

/**
 * The Go server validates what it is sent and stays the authority; this only
 * gives the operator immediate feedback instead of a round trip.
 *
 * The threshold arrives as the text of a number input, which a browser leaves
 * as whatever was typed. It is parsed here rather than coerced, so "3.5" and
 * "many" are told apart from a count and reported instead of being rounded or
 * read as 0 — the value that turns the automatic removal off.
 */
const tenantCommentSettingsSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  const thresholdError = t(
    "admin.settings.comments.validation.auto_hide_range",
    { max: MAX_TENANT_COMMENT_AUTO_HIDE_REPORT_THRESHOLD }
  );

  return z.object({
    tenantId,
    autoHideReportThreshold: z
      .string()
      .trim()
      .regex(/^\d+$/u, { error: thresholdError })
      .transform(Number)
      .refine(
        (value) => value <= MAX_TENANT_COMMENT_AUTO_HIDE_REPORT_THRESHOLD,
        { error: thresholdError }
      ),
    commentMode: z.enum(TENANT_COMMENT_MODES, {
      error: t("admin.settings.comments.validation.mode_required"),
    }),
  });
};

/**
 * Both boxes are written together. An unchecked box is absent from the form,
 * which is off. Sales on while the pages stay off is a pair the server keeps.
 */
const tenantCreatorPageSettingsSchema = async (locale: Locale) => {
  const tenantId = await tenantIdFormSchema(locale);

  return z.object({
    creatorPagesEnabled: checkboxOnFormSchema,
    creatorPagesShowSales: checkboxOnFormSchema,
    tenantId,
  });
};

const tenantEpisodeReviewSettingsSchema = async (locale: Locale) => {
  const tenantId = await tenantIdFormSchema(locale);

  return z.object({
    episodeReviewRequired: checkboxOnFormSchema,
    tenantId,
  });
};

const tenantAgeVerificationSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    tenantId,
    ageVerification: z.enum(TENANT_AGE_VERIFICATIONS, {
      error: t("admin.settings.age_verification.validation.required"),
    }),
  });
};

/**
 * Each nomination is empty, which clears it, or a page id. Whether that page is
 * a published page of the tenant is the server's check.
 */
const tenantLegalPagesSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  const error = t("admin.settings.legal_pages.validation.page_invalid");

  // The card always posts both fields, and an empty one clears its nomination,
  // so a missing one is refused rather than read as empty.
  const pageId = z
    .custom<unknown>(isFormText, { error })
    .pipe(optionalRecordId(error));

  return z.object({
    tenantId,
    privacyPageId: pageId,
    termsPageId: pageId,
  });
};

/**
 * The list arrives as one `entries` field per input, blank ones included, and
 * is checked entry by entry with the rule the settings card applies as each
 * field is left — the server's own, so a list this accepts is one the server
 * accepts. The switch is a checkbox, present only while it is on.
 */
const tenantEmailRejectionSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    entries: z.array(z.string()).transform((values, context) => {
      const result = parseEmailRejectionEntries(values);

      if (result.ok) {
        return result.entries;
      }

      context.addIssue({
        code: "custom",
        message:
          result.reason === "too_many"
            ? t("admin.settings.email_rejection.validation.too_many", {
                max: MAX_EMAIL_REJECTION_ENTRIES,
              })
            : t("admin.settings.email_rejection.validation.entry_invalid", {
                entry: result.entry,
              }),
      });

      return z.NEVER;
    }),
    rejectDisposableDomains: checkboxOnFormSchema,
    revision: z.coerce
      .string()
      .trim()
      .regex(/^\d{1,19}$/u, t("admin.settings.policy.revision_invalid"))
      .transform(BigInt),
    tenantId,
  });
};

/**
 * The paths arrive as one `excluded_paths` field per input, blank ones
 * included, and are checked entry by entry with the rule the settings card
 * applies as each field is left — the server's own, so a list this accepts is
 * one the server accepts. The crawlers arrive as one `excluded_user_agents`
 * field per ticked box; whether each is a crawler the server offers is the
 * server's check.
 */
const tenantCrawlerSettingsSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    excludedPaths: z.array(z.string()).transform((values, context) => {
      const result = parseCrawlerPaths(values);

      if (result.ok) {
        return result.paths;
      }

      context.addIssue({
        code: "custom",
        message:
          result.reason === "too_many"
            ? t("admin.settings.crawlers.validation.too_many", {
                max: MAX_CRAWLER_EXCLUDED_PATHS,
              })
            : crawlerPathMessage(t, result),
      });

      return z.NEVER;
    }),
    excludedUserAgents: z.array(z.string()),
    revision: z.coerce
      .string()
      .trim()
      .regex(/^\d{1,19}$/u, t("admin.settings.policy.revision_invalid"))
      .transform(BigInt),
    tenantId,
  });
};

/**
 * `translationLocale` is the language whose copy the card saves. Blank, or
 * absent, writes the default language, which is what the API takes an absent
 * one for and what the card edits when the site's languages cannot be read.
 *
 * The card always posts the three texts, and an empty one clears its copy, so
 * a missing one is refused rather than read as empty.
 */
const siteSettingsSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  const text = z.string({ error: t("errors.validation") });

  return z.object({
    tenantId,
    copyrightText: text,
    siteDescription: text,
    siteTagline: text,
    translationLocale: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z
        .enum(getLocales(), {
          error: t("admin.settings.site.locale_not_offered"),
        })
        .optional()
    ),
  });
};

export const updateSiteSettingsAction = async (
  _prevState: SiteSettingsActionState,
  formData: FormData
): Promise<SiteSettingsActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    siteSettingsSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      copyrightText: { kind: "value", name: "copyright_text" },
      siteDescription: { kind: "value", name: "site_description" },
      siteTagline: { kind: "value", name: "site_tagline" },
      tenantId: { kind: "value", name: "tenant_id" },
      translationLocale: { kind: "value", name: "translation_locale" },
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantSiteSettings(parsed.data, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  updateTag(tenantSiteSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.site.saved"),
    ok: true,
  };
};

export const updateTenantTimezoneAction = async (
  _prevState: TenantTimezoneActionState,
  formData: FormData
): Promise<TenantTimezoneActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const t = await getMessagesFor(locale);
  const schema = await tenantTimezoneSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      tenantId: { kind: "value", name: "tenant_id" },
      timezone: "value",
    })
  );

  if (!parsed.success) {
    // One control, so the field message is the form message.
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { tenantId, timezone } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantTimezone({ tenantId, timezone }, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the time zone through a private cache, so without
  // this the operator would keep seeing the previous value in the same session.
  updateTag(tenantSiteCacheTag(tenantId));

  return {
    message: t("admin.settings.timezone.saved"),
    ok: true,
  };
};

export const updateTenantLocalesAction = async (
  _prevState: TenantLocalesActionState,
  formData: FormData
): Promise<TenantLocalesActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const t = await getMessagesFor(locale);
  const schema = await tenantLocalesSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      defaultLocale: { kind: "value", name: "default_locale" },
      supportedLocales: { kind: "values", name: "supported_locales" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    // The two controls answer for one setting, so the message is the form's.
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { defaultLocale, supportedLocales, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantLocales({ defaultLocale, supportedLocales, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The settings screen, the page editor's language tabs, and cookie-less
  // `getAdminLocale()` read the languages through a private cache. The proxy
  // holds the default a request with no display-language cookie is rewritten
  // onto, and every process drops a copy it read before this tag moved.
  updateTag(tenantSiteCacheTag(tenantId));
  forgetTenantRouting(tenantId);
  // The genre list names each genre in the default locale, and the catalog
  // reads name each series and episode the same way, so a new default renames
  // them. The dashboard, the campaign prices, and the free windows are filed
  // under the episodes' tag.
  updateTag(genresCacheTag(tenantId));
  updateTag(seriesListCacheTag(tenantId));
  updateTag(episodesCacheTag(tenantId));
  updateTag(accessTicketsCacheTag(tenantId));
  updateTag(purchasesCacheTag(tenantId));

  return {
    message: t("admin.settings.locales.saved"),
    ok: true,
  };
};

export const updateTenantCommentSettingsAction = async (
  _prevState: TenantCommentSettingsActionState,
  formData: FormData
): Promise<TenantCommentSettingsActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const t = await getMessagesFor(locale);
  const schema = await tenantCommentSettingsSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      autoHideReportThreshold: {
        kind: "value",
        name: "auto_hide_report_threshold",
      },
      commentMode: { kind: "value", name: "comment_mode" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { autoHideReportThreshold, commentMode, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantCommentSettings(
      { autoHideReportThreshold, commentMode, tenantId },
      locale
    )
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads these through a private cache, so without this
  // the operator would keep seeing the previous choice in the same session. The
  // storefront's own cached copy is dropped by the API as the update lands.
  updateTag(tenantCommentSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.comments.saved"),
    ok: true,
  };
};

export const updateTenantEpisodeReviewSettingsAction = async (
  _prevState: TenantEpisodeReviewSettingsActionState,
  formData: FormData
): Promise<TenantEpisodeReviewSettingsActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantEpisodeReviewSettingsSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      episodeReviewRequired: {
        kind: "value",
        name: "episode_review_required",
      },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { episodeReviewRequired, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantEpisodeReviewSettings(
      { episodeReviewRequired, tenantId },
      locale
    )
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  updateTag(tenantEpisodeReviewSettingsCacheTag(tenantId));
  // Turning review on submits every scheduled episode, which the episode
  // reads and the dashboard filed under the episodes' tag report.
  updateTag(episodesCacheTag(tenantId));

  return {
    message: t("admin.settings.episode_review.saved"),
    ok: true,
  };
};

export const updateTenantCreatorPageSettingsAction = async (
  _prevState: TenantCreatorPageSettingsActionState,
  formData: FormData
): Promise<TenantCreatorPageSettingsActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantCreatorPageSettingsSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      creatorPagesEnabled: { kind: "value", name: "creator_pages_enabled" },
      creatorPagesShowSales: {
        kind: "value",
        name: "creator_pages_show_sales",
      },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { creatorPagesEnabled, creatorPagesShowSales, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantCreatorPageSettings(
      { creatorPagesEnabled, creatorPagesShowSales, tenantId },
      locale
    )
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads these through a private cache, so without this
  // the operator would keep seeing the previous switches in the same session.
  // The storefront's own cached copy is dropped by the API as the update lands.
  updateTag(tenantCreatorPageSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.creator_pages.saved"),
    ok: true,
  };
};

export const updateTenantAgeVerificationAction = async (
  _prevState: TenantAgeVerificationActionState,
  formData: FormData
): Promise<TenantAgeVerificationActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const t = await getMessagesFor(locale);
  const schema = await tenantAgeVerificationSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ageVerification: { kind: "value", name: "age_verification" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { ageVerification, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantAgeVerification({ ageVerification, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the rule through a private cache, so without this
  // the operator would keep seeing the previous choice in the same session. The
  // storefront's own cached copies are dropped by the API as the update lands.
  updateTag(tenantAgeVerificationCacheTag(tenantId));

  return {
    message: t("admin.settings.age_verification.saved"),
    ok: true,
  };
};

export const updateTenantLegalPagesAction = async (
  _prevState: TenantLegalPagesActionState,
  formData: FormData
): Promise<TenantLegalPagesActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const t = await getMessagesFor(locale);
  const schema = await tenantLegalPagesSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      privacyPageId: { kind: "value", name: "privacy_page_id" },
      termsPageId: { kind: "value", name: "terms_page_id" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { privacyPageId, tenantId, termsPageId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantLegalPages({ privacyPageId, tenantId, termsPageId }, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the nominations through a private cache. The
  // storefront's own cached copy is dropped by the API as the update lands.
  updateTag(tenantLegalPagesCacheTag(tenantId));

  return {
    message: t("admin.settings.legal_pages.saved"),
    ok: true,
  };
};

export const updateTenantEmailRejectionAction = async (
  _prevState: TenantEmailRejectionActionState,
  formData: FormData
): Promise<TenantEmailRejectionActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantEmailRejectionSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      entries: "values",
      rejectDisposableDomains: {
        kind: "value",
        name: "reject_disposable_domains",
      },
      revision: { kind: "value", name: "revision" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    const fieldErrors = toFieldErrors(parsed.error);

    return {
      fieldErrors: { entries: fieldErrors.entries },
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { entries, rejectDisposableDomains, revision, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantEmailRejectionSettings(
      {
        entries,
        tenantId,
        rejectDisposableDomains,
        expectedRevision: revision,
      },
      locale
    )
  );

  if (!result.ok) {
    return {
      fieldErrors: result.entriesError
        ? { entries: result.entriesError }
        : undefined,
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the setting through a private cache, so without
  // this the operator would keep seeing the previous list in the same session.
  // The storefront reads it in the API on every sign-up, through no cache.
  updateTag(tenantEmailRejectionSettingsCacheTag(tenantId));

  return { message: t("admin.settings.email_rejection.saved"), ok: true };
};

export const updateTenantCrawlerSettingsAction = async (
  _prevState: TenantCrawlerSettingsActionState,
  formData: FormData
): Promise<TenantCrawlerSettingsActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantCrawlerSettingsSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      excludedPaths: { kind: "values", name: "excluded_paths" },
      excludedUserAgents: { kind: "values", name: "excluded_user_agents" },
      revision: { kind: "value", name: "revision" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    const fieldErrors = toFieldErrors(parsed.error);

    return {
      fieldErrors: {
        excludedPaths: fieldErrors.excludedPaths,
        excludedUserAgents: fieldErrors.excludedUserAgents,
      },
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { excludedPaths, excludedUserAgents, revision, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantCrawlerSettings(
      {
        excludedPaths,
        excludedUserAgents,
        tenantId,
        expectedRevision: revision,
      },
      locale
    )
  );

  if (!result.ok) {
    return {
      fieldErrors: result.fieldErrors,
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the setting through a private cache, so without
  // this the operator would keep seeing the previous exclusions in the same
  // session. The storefront's copy is dropped by the API as the update lands.
  updateTag(tenantCrawlerSettingsCacheTag(tenantId));

  return { message: t("admin.settings.crawlers.saved"), ok: true };
};

/**
 * Each field holds a bare code or the whole `<meta>` element the service
 * shows, and is read with the rule the settings card applies as it is left,
 * so what is sent is the code alone. Blank clears the code.
 */
const tenantSiteVerificationSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  const code = (service: SiteVerificationService) =>
    z.string().transform((value, context) => {
      const result = parseSiteVerificationCode(service, value);

      if (result.ok) {
        return result.code;
      }

      context.addIssue({
        code: "custom",
        message: siteVerificationCodeMessage(t, service, result.reason),
      });

      return z.NEVER;
    });

  return z.object({
    bing: code("bing"),
    google: code("google"),
    tenantId,
  });
};

export const updateTenantSiteVerificationAction = async (
  _prevState: TenantSiteVerificationActionState,
  formData: FormData
): Promise<TenantSiteVerificationActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantSiteVerificationSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      bing: { kind: "value", name: "bing_site_verification" },
      google: { kind: "value", name: "google_site_verification" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    const fieldErrors = toFieldErrors(parsed.error);

    return {
      fieldErrors: { bing: fieldErrors.bing, google: fieldErrors.google },
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { bing, google, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantSiteVerification({ bing, google, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      fieldErrors: result.fieldErrors,
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the codes through a private cache, so without
  // this the operator would keep seeing the previous ones in the same session.
  // The storefront's copy is dropped by the API as the update lands.
  updateTag(tenantSiteVerificationCacheTag(tenantId));

  return { message: t("admin.settings.site_verification.saved"), ok: true };
};

/**
 * The Go server trims the message and measures it in characters
 * (`signupsettings.Normalize`), and stays the authority; this only gives the
 * operator immediate feedback instead of a round trip.
 */
const tenantSignUpSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    closedMessage: z
      .string()
      .default("")
      .refine(
        (value) =>
          signUpClosedMessageLength(value) <= MAX_SIGN_UP_CLOSED_MESSAGE_LENGTH,
        {
          error: t("admin.settings.sign_up.validation.message_too_long", {
            max: MAX_SIGN_UP_CLOSED_MESSAGE_LENGTH,
          }),
        }
      )
      .transform((value) => value.trim()),
    signUpOpen: checkboxOnFormSchema,
    tenantId: z.string().trim().min(1, t("admin.settings.tenant_missing")),
  });
};

export const updateTenantSignUpSettingsAction = async (
  _prevState: TenantSignUpSettingsActionState,
  formData: FormData
): Promise<TenantSignUpSettingsActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantSignUpSettingsSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      closedMessage: { kind: "value", name: "closed_message" },
      signUpOpen: { kind: "value", name: "sign_up_open" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    const fieldErrors = toFieldErrors(parsed.error);

    return {
      fieldErrors: { closedMessage: fieldErrors.closedMessage },
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { closedMessage, signUpOpen, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantSignUpSettings({ closedMessage, signUpOpen, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      fieldErrors: result.closedMessageError
        ? { closedMessage: result.closedMessageError }
        : undefined,
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the setting through a private cache, so without
  // this the operator would keep seeing the previous state in the same
  // session. The storefront's copy is dropped by the API as the update lands.
  updateTag(tenantSignUpSettingsCacheTag(tenantId));

  return {
    message: t(
      result.settings.signUpOpen
        ? "admin.settings.sign_up.saved_open"
        : "admin.settings.sign_up.saved_closed"
    ),
    ok: true,
  };
};

/**
 * Each rate is a percentage with at most two decimal places, empty for none,
 * and the name and the number are trimmed, empty clearing them. The Go server
 * applies the same rules and stays the authority; this only gives the operator
 * immediate feedback instead of a round trip.
 */
const tenantTaxSettingsSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  const rate = z
    .string()
    .default("")
    .transform((value, context) => {
      const bps = ratePercentToBps(value);

      if (bps !== undefined) {
        return bps;
      }

      context.addIssue({
        code: "custom",
        message: t("admin.settings.tax.validation.rate"),
      });

      return z.NEVER;
    });

  return z.object({
    tenantId,
    invoiceLegalName: z
      .string()
      .default("")
      .transform((value) => value.trim())
      .superRefine((value, context) => {
        const problem = invoiceLegalNameProblem(value);

        if (problem === "too_long") {
          context.addIssue({
            code: "custom",
            message: t("admin.settings.tax.validation.legal_name_too_long", {
              max: MAX_INVOICE_LEGAL_NAME_LENGTH,
            }),
          });
        } else if (problem === "control") {
          context.addIssue({
            code: "custom",
            message: t("admin.settings.tax.validation.legal_name_control"),
          });
        }
      }),
    invoiceRegistrationNumber: z
      .string()
      .default("")
      .transform((value) => value.trim())
      .superRefine((value, context) => {
        const problem = invoiceRegistrationNumberProblem(value);

        if (problem === "too_long") {
          context.addIssue({
            code: "custom",
            message: t(
              "admin.settings.tax.validation.registration_number_too_long",
              { max: MAX_INVOICE_REGISTRATION_NUMBER_LENGTH }
            ),
          });
        } else if (problem === "whitespace") {
          context.addIssue({
            code: "custom",
            message: t(
              "admin.settings.tax.validation.registration_number_whitespace"
            ),
          });
        }
      }),
    taxRateBps: rate,
    withholdingRateBps: rate,
  });
};

export const updateTenantTaxSettingsAction = async (
  _prevState: TenantTaxSettingsActionState,
  formData: FormData
): Promise<TenantTaxSettingsActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantTaxSettingsSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      invoiceLegalName: { kind: "value", name: "invoice_legal_name" },
      invoiceRegistrationNumber: {
        kind: "value",
        name: "invoice_registration_number",
      },
      taxRateBps: { kind: "value", name: "tax_rate" },
      tenantId: { kind: "value", name: "tenant_id" },
      withholdingRateBps: { kind: "value", name: "withholding_rate" },
    })
  );

  if (!parsed.success) {
    const fieldErrors = toFieldErrors(parsed.error);

    return {
      fieldErrors: {
        invoiceLegalName: fieldErrors.invoiceLegalName,
        invoiceRegistrationNumber: fieldErrors.invoiceRegistrationNumber,
        taxRateBps: fieldErrors.taxRateBps,
        withholdingRateBps: fieldErrors.withholdingRateBps,
      },
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { tenantId, ...settings } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantTaxSettings({ ...settings, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      fieldErrors: result.fieldErrors,
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the settings through a private cache, so
  // without this the operator would keep seeing the previous ones in the same
  // session. The storefront's copy is dropped by the API as the update lands.
  updateTag(tenantTaxSettingsCacheTag(tenantId));

  return {
    message: t("admin.settings.tax.saved"),
    ok: true,
  };
};

/**
 * The API checks the addresses and the password; this only refuses a form with
 * a blank field.
 */
const emailChangeSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  const required = t("admin.settings.email_change.all_fields_required");
  const email = z.string({ error: required }).trim().min(1, required);

  return z.object({
    tenantId,
    currentEmail: email,
    currentPassword: z.string({ error: required }).min(1, required),
    newEmail: email,
  });
};

export const requestEmailChangeAction = async (
  _prevState: EmailChangeActionState,
  formData: FormData
): Promise<EmailChangeActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    emailChangeSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      currentEmail: { kind: "value", name: "current_email" },
      currentPassword: { kind: "value", name: "current_password" },
      newEmail: { kind: "value", name: "new_email" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { currentEmail, currentPassword, newEmail, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    requestAdminEmailChange(
      tenantId,
      currentEmail,
      newEmail,
      currentPassword,
      locale
    )
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  return {
    message: t("admin.settings.email_change.requested"),
    ok: true,
  };
};
