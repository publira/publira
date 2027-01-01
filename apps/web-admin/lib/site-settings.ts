import { rpcErrorHasFieldViolation } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { getMessagesFor } from "./messages";
import {
  readSettings,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";
import type { TenantLocales } from "./tenant-locales";

export interface TenantSiteSettings {
  copyrightText: string;
  siteDescription: string;
  siteTagline: string;
}

export type GetTenantSiteSettingsResult = SettingsReadResult<{
  settings: TenantSiteSettings;
}>;

export type UpdateTenantSiteSettingsResult = SettingsRequestResult<{
  settings: TenantSiteSettings;
}>;

const defaultSettings: TenantSiteSettings = {
  copyrightText: "",
  siteDescription: "",
  siteTagline: "",
};

/**
 * Tag the settings screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved copy visible in the same session instead of leaving
 * the previous text in the private cache. Distinct from `tenant:<id>:site`,
 * which carries the public read of the tenant's name, theme, and default
 * locale — none of which this screen writes.
 */
export const tenantSiteSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "site-settings");

const getTenantSiteSettingsForSession = async (
  tenantId: string,
  translationLocale: Locale | undefined,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetTenantSiteSettingsResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.site.load_failed"),
    request: (options) =>
      apiClient.auth.getTenantConfig(
        {
          locale: translationLocale ?? "",
          tenant: { tenantId },
        },
        options
      ),
    tags: [tenantSiteSettingsCacheTag(tenantId)],
    toData: (response) => ({
      settings: {
        copyrightText: response.copyrightText ?? "",
        siteDescription: response.siteDescription ?? "",
        siteTagline: response.siteTagline ?? "",
      },
    }),
  });
};

/**
 * One language's site copy, read through the admin API with the operator's
 * session. Without a language it is the default language's.
 *
 * Not through the public `GetTenant`, although it answers the same three
 * fields: that RPC falls back to another language's copy where a language has
 * none, which is what a reader should see, and a tab opened on that answer
 * would save the other language's copy as its own. `GetTenantConfig` answers
 * exactly the language's copy, empty where none was written.
 */
export const getTenantSiteSettings = (
  tenantId: string,
  translationLocale: Locale | undefined,
  locale: Locale
): Promise<GetTenantSiteSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantSiteSettingsForSession(
      tenantId,
      translationLocale,
      locale,
      sessionId
    )
  );

/**
 * The **Public site display** card: a tab per language the site offers, and
 * the copy of the one it edits.
 */
export interface TenantSiteSettingsTabs {
  /**
   * The languages that have a tab, in the registry's order. None when the
   * site's languages cannot be read: a tab for a language the site does not
   * offer would only save into a refusal, so the card then edits the default
   * language's copy without tabs.
   */
  locales: readonly Locale[];
  /** The tab the card opens on, undefined only when it has no tabs. */
  shownLocale: Locale | undefined;
  settings: TenantSiteSettings;
  /** The tabs whose language has copy written in it. */
  translatedLocales: readonly Locale[];
}

export type GetTenantSiteSettingsTabsResult =
  SettingsReadResult<TenantSiteSettingsTabs>;

const hasCopy = (settings: TenantSiteSettings): boolean =>
  [settings.copyrightText, settings.siteDescription, settings.siteTagline].some(
    (field) => field.trim() !== ""
  );

/**
 * The card's tabs, opened on the language the URL names when the site offers
 * it and on the default language otherwise. Every tab's copy is read, since
 * the API has no other way to say which languages have some, and one failed
 * read fails the card as a single failed read did before it had tabs.
 */
export const getTenantSiteSettingsTabs = async ({
  locale,
  requestedLocale,
  tenantId,
  tenantLocales,
}: {
  locale: Locale;
  requestedLocale: Locale | undefined;
  tenantId: string;
  tenantLocales: TenantLocales | null;
}): Promise<GetTenantSiteSettingsTabsResult> => {
  if (!tenantLocales) {
    const result = await getTenantSiteSettings(tenantId, undefined, locale);

    return result.ok
      ? {
          locales: [],
          ok: true,
          settings: result.settings,
          shownLocale: undefined,
          translatedLocales: [],
        }
      : result;
  }

  const { defaultLocale, supportedLocales: locales } = tenantLocales;

  const results = await Promise.all(
    locales.map((code) => getTenantSiteSettings(tenantId, code, locale))
  );

  const copies = new Map<Locale, TenantSiteSettings>();

  for (const [index, result] of results.entries()) {
    if (!result.ok) {
      return result;
    }

    copies.set(locales[index], result.settings);
  }

  const shownLocale =
    requestedLocale && locales.includes(requestedLocale)
      ? requestedLocale
      : defaultLocale;

  return {
    locales,
    shownLocale,
    ok: true,
    settings: copies.get(shownLocale) ?? defaultSettings,
    translatedLocales: locales.filter((code) => {
      const copy = copies.get(code);

      return copy !== undefined && hasCopy(copy);
    }),
  };
};

export const updateTenantSiteSettings = async (
  input: {
    tenantId: string;
    copyrightText: string;
    siteDescription: string;
    siteTagline: string;
    /** The language the copy is written in; absent, the default language. */
    translationLocale?: Locale;
  },
  locale: Locale
): Promise<UpdateTenantSiteSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.site.save_failed"),
    // A tab opened before its language was switched off saves into a language
    // the site no longer offers.
    refused: (error) =>
      rpcErrorHasFieldViolation(error, "locale")
        ? { message: t("admin.settings.site.validation.locale_not_offered") }
        : undefined,
    request: (options) =>
      apiClient.auth.updateTenantConfig(
        {
          copyrightText: input.copyrightText,
          locale: input.translationLocale ?? "",
          siteDescription: input.siteDescription,
          siteTagline: input.siteTagline,
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => ({
      settings: {
        copyrightText: response.copyrightText ?? "",
        siteDescription: response.siteDescription ?? "",
        siteTagline: response.siteTagline ?? "",
      },
    }),
  });
};
