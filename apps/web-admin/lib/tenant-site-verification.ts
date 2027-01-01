import type { TenantSiteVerification as RpcTenantSiteVerification } from "@publira/api-client/admin/types";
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

/** The codes the storefront proves the site is the tenant's with. */
export interface TenantSiteVerification {
  /** Google Search Console's google-site-verification code, empty for none. */
  google: string;
  /** Bing Webmaster Tools' msvalidate.01 code, empty for none. */
  bing: string;
}

export type TenantSiteVerificationResult = SettingsReadResult<{
  siteVerification: TenantSiteVerification;
}>;

/** Refusals worded for the field each belongs to. */
export type TenantSiteVerificationFieldErrors = Partial<
  Record<keyof TenantSiteVerification, string>
>;

export type UpdateTenantSiteVerificationResult = SettingsRequestResult<
  { siteVerification: TenantSiteVerification },
  {
    fieldErrors: TenantSiteVerificationFieldErrors;
  }
>;

/**
 * Tag the settings screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved codes visible in the same session instead of leaving
 * the previous ones in the private cache.
 */
export const tenantSiteVerificationCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "site-verification");

type RawTenantSiteVerification = Pick<
  RpcTenantSiteVerification,
  "bingSiteVerification" | "googleSiteVerification"
>;

const toTenantSiteVerification = (
  siteVerification?: RawTenantSiteVerification
): TenantSiteVerification => ({
  bing: siteVerification?.bingSiteVerification ?? "",
  google: siteVerification?.googleSiteVerification ?? "",
});

const getTenantSiteVerificationForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantSiteVerificationResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.site_verification.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantSiteVerification(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantSiteVerificationCacheTag(tenantId)],
    toData: (response) => ({
      siteVerification: toTenantSiteVerification(response.siteVerification),
    }),
  });
};

/**
 * The API answers this to a tenant administrator only, so the settings screen
 * calls it for one and renders the card read-only for anyone else without
 * asking: a refusal there says nothing the read-only notice does not.
 */
export const getTenantSiteVerification = (
  tenantId: string,
  locale: Locale
): Promise<TenantSiteVerificationResult> =>
  settleSettingsRead((sessionId) =>
    getTenantSiteVerificationForSession(tenantId, locale, sessionId)
  );

/**
 * Which code the API refused. The Action reads each one by the server's rule
 * first, so a refused code is one the two rules read differently; the server's
 * answer is the one that stands.
 */
const refusedField = (
  cause: unknown
): keyof TenantSiteVerification | undefined => {
  if (
    rpcErrorHasFieldViolation(
      cause,
      "site_verification.google_site_verification"
    )
  ) {
    return "google";
  }

  if (
    rpcErrorHasFieldViolation(cause, "site_verification.bing_site_verification")
  ) {
    return "bing";
  }

  return undefined;
};

/** Writes both codes, an empty one clearing it. */
export const updateTenantSiteVerification = async (
  input: { tenantId: string } & TenantSiteVerification,
  locale: Locale
): Promise<UpdateTenantSiteVerificationResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.site_verification.save_failed"),
    refused: (error) => {
      const refused = refusedField(error);

      if (refused) {
        const message = t(
          "admin.settings.site_verification.validation.invalid"
        );

        return { message, fieldErrors: { [refused]: message } };
      }
    },
    request: (options) =>
      apiClient.tenantSettings.updateTenantSiteVerification(
        {
          siteVerification: {
            bingSiteVerification: input.bing,
            googleSiteVerification: input.google,
          },
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => ({
      siteVerification: toTenantSiteVerification(response.siteVerification),
    }),
  });
};
