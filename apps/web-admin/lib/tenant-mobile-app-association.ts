import type { TenantMobileAppAssociation as RpcTenantMobileAppAssociation } from "@publira/api-client/admin/types";
import {
  RPC_ERROR_METADATA,
  RPC_ERROR_REASON,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
  rpcErrorReasonMetadataNumber,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { getMessagesFor } from "./messages";
import {
  readSharedSettings,
  requestSettings,
  settleSharedSettingsRead,
} from "./settings-request";
import type {
  SharedSettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";

/** The Android app the tenant's links open in. */
export interface TenantAndroidAppAssociation {
  applicationId: string;
  sha256CertFingerprints: string[];
}

/** The iOS app the tenant's links open in. */
export interface TenantIosAppAssociation {
  teamId: string;
  bundleIdentifier: string;
}

/** A platform is absent where the tenant publishes no app on it. */
export interface TenantMobileAppAssociation {
  android?: TenantAndroidAppAssociation;
  ios?: TenantIosAppAssociation;
}

export type GetTenantMobileAppAssociationResult = SharedSettingsReadResult<{
  association: TenantMobileAppAssociation;
}>;

export type UpdateTenantMobileAppAssociationResult = SettingsRequestResult<{
  association: TenantMobileAppAssociation;
}>;

/** The most signing certificates the API stores for one Android app. */
export const MAX_ANDROID_CERT_FINGERPRINTS = 10;

export const tenantMobileAppAssociationCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "console-mobile-app-association");

type RawTenantMobileAppAssociation = Pick<
  RpcTenantMobileAppAssociation,
  "android" | "ios"
>;

const toTenantMobileAppAssociation = (
  association?: RawTenantMobileAppAssociation
): TenantMobileAppAssociation => ({
  android: association?.android
    ? {
        applicationId: association.android.applicationId ?? "",
        sha256CertFingerprints: [
          ...(association.android.sha256CertFingerprints ?? []),
        ],
      }
    : undefined,
  ios: association?.ios
    ? {
        bundleIdentifier: association.ios.bundleIdentifier ?? "",
        teamId: association.ios.teamId ?? "",
      }
    : undefined,
});

const getTenantMobileAppAssociationForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<GetTenantMobileAppAssociationResult>> => {
  "use cache";

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.app_links.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantMobileAppAssociation(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantMobileAppAssociationCacheTag(tenantId)],
    toData: (response) => ({
      association: toTenantMobileAppAssociation(response.association),
    }),
  });
};

export const getTenantMobileAppAssociation =
  (): Promise<GetTenantMobileAppAssociationResult> =>
    settleSharedSettingsRead(getTenantMobileAppAssociationForTenant);

/** Which field the API refused, as the form names it to the operator. */
const refusedFieldMessage = async (
  cause: unknown,
  association: TenantMobileAppAssociation,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasFieldViolation(cause, "association.android.application_id")) {
    return t("admin.settings.app_links.validation.application_id_invalid");
  }

  if (
    rpcErrorHasFieldViolation(
      cause,
      "association.android.sha256_cert_fingerprints"
    )
  ) {
    return t("admin.settings.app_links.validation.fingerprints_count", {
      max: MAX_ANDROID_CERT_FINGERPRINTS,
    });
  }

  const fingerprints = association.android?.sha256CertFingerprints ?? [];

  const refused = fingerprints.find((_, index) =>
    rpcErrorHasFieldViolation(
      cause,
      `association.android.sha256_cert_fingerprints[${index}]`
    )
  );

  if (refused !== undefined) {
    return t("admin.settings.app_links.errors.fingerprint_refused", {
      fingerprint: refused,
    });
  }

  if (rpcErrorHasFieldViolation(cause, "association.ios.team_id")) {
    return t("admin.settings.app_links.validation.team_id_invalid");
  }

  if (rpcErrorHasFieldViolation(cause, "association.ios.bundle_identifier")) {
    return t("admin.settings.app_links.validation.bundle_identifier_invalid");
  }

  return undefined;
};

/**
 * The refusal of removing or replacing the app a store sells in while that
 * store still bills subscriptions, with how many it bills.
 */
const outstandingSubscriptionsMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  const appStore = RPC_ERROR_REASON.appStoreSubscriptionsOutstanding;

  if (rpcErrorHasReason(cause, appStore)) {
    const count = rpcErrorReasonMetadataNumber(
      cause,
      appStore,
      RPC_ERROR_METADATA.subscriptionCount
    );

    return t(
      "admin.settings.app_links.errors.app_store_subscriptions_outstanding",
      { count: count ?? 0 }
    );
  }

  const googlePlay = RPC_ERROR_REASON.googlePlaySubscriptionsOutstanding;

  if (rpcErrorHasReason(cause, googlePlay)) {
    const count = rpcErrorReasonMetadataNumber(
      cause,
      googlePlay,
      RPC_ERROR_METADATA.subscriptionCount
    );

    return t(
      "admin.settings.app_links.errors.google_play_subscriptions_outstanding",
      { count: count ?? 0 }
    );
  }

  return undefined;
};

/** Writes both platforms: an absent one is cleared. */
export const updateTenantMobileAppAssociation = async (
  input: { tenantId: string; association: TenantMobileAppAssociation },
  locale: Locale
): Promise<UpdateTenantMobileAppAssociationResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.app_links.save_failed"),
    overrides: async (error) => ({
      "invalid-argument": await refusedFieldMessage(
        error,
        input.association,
        locale
      ),
      precondition: await outstandingSubscriptionsMessage(error, locale),
    }),
    request: (options) =>
      apiClient.tenantSettings.updateTenantMobileAppAssociation(
        {
          association: {
            android: input.association.android,
            ios: input.association.ios,
          },
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => ({
      association: toTenantMobileAppAssociation(response.association),
    }),
  });
};
