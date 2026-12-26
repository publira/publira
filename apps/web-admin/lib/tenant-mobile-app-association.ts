import type {
  TenantAndroidAppAssociation as RpcTenantAndroidAppAssociation,
  TenantIosAppAssociation as RpcTenantIosAppAssociation,
} from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_METADATA,
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
  rpcErrorReasonMetadataNumber,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { apiClient, withSessionHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { getMessagesFor } from "./messages";
import { getAccessToken } from "./session";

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

export type TenantMobileAppAssociationResult =
  | { ok: true; association: TenantMobileAppAssociation }
  | { ok: false; message: string; requiresSignIn?: boolean };

/** The most signing certificates the API stores for one Android app. */
export const MAX_ANDROID_CERT_FINGERPRINTS = 10;

export const tenantMobileAppAssociationCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "console-mobile-app-association");

type RawTenantAndroidAppAssociation = Pick<
  RpcTenantAndroidAppAssociation,
  "applicationId" | "sha256CertFingerprints"
>;

type RawTenantIosAppAssociation = Pick<
  RpcTenantIosAppAssociation,
  "bundleIdentifier" | "teamId"
>;

const toTenantMobileAppAssociation = (association?: {
  android?: RawTenantAndroidAppAssociation;
  ios?: RawTenantIosAppAssociation;
}): TenantMobileAppAssociation => ({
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

const getTenantMobileAppAssociationForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantMobileAppAssociationResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);
  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: !sessionId,
    };
  }

  cacheTag(tenantMobileAppAssociationCacheTag(normalizedTenantId));

  try {
    const response =
      await apiClient.tenantSettings.getTenantMobileAppAssociation(
        { tenant: { tenantId: normalizedTenantId } },
        withSessionHeaders(sessionId)
      );

    return {
      association: toTenantMobileAppAssociation(response.association),
      ok: true,
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(
        error,
        t("admin.settings.app_links.load_failed"),
        { locale }
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const getTenantMobileAppAssociation = async (
  tenantId: string,
  locale: Locale
): Promise<TenantMobileAppAssociationResult> =>
  settleCachedRead(
    await getTenantMobileAppAssociationForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
  );

/** Which field the API refused, as the form names it to the operator. */
const refusedFieldMessage = (
  cause: unknown,
  association: TenantMobileAppAssociation,
  t: Awaited<ReturnType<typeof getMessagesFor>>
): string | undefined => {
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
    return t("admin.settings.app_links.validation.fingerprint_refused", {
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
const outstandingSubscriptionsMessage = (
  cause: unknown,
  t: Awaited<ReturnType<typeof getMessagesFor>>
): string | undefined => {
  const appStore = RPC_ERROR_REASON.appStoreSubscriptionsOutstanding;

  if (rpcErrorHasReason(cause, appStore)) {
    const count = rpcErrorReasonMetadataNumber(
      cause,
      appStore,
      RPC_ERROR_METADATA.subscriptionCount
    );

    return t(
      "admin.settings.app_links.validation.app_store_subscriptions_outstanding",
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
      "admin.settings.app_links.validation.google_play_subscriptions_outstanding",
      { count: count ?? 0 }
    );
  }

  return undefined;
};

/** Writes both platforms: an absent one is cleared. */
export const updateTenantMobileAppAssociation = async (
  input: { tenantId: string; association: TenantMobileAppAssociation },
  locale: Locale
): Promise<TenantMobileAppAssociationResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = input.tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response =
      await apiClient.tenantSettings.updateTenantMobileAppAssociation(
        {
          association: {
            android: input.association.android,
            ios: input.association.ios,
          },
          tenant: { tenantId: normalizedTenantId },
        },
        withSessionHeaders(sessionId)
      );

    return {
      association: toTenantMobileAppAssociation(response.association),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);
    const fieldMessage = refusedFieldMessage(error, input.association, t);
    const preconditionMessage = outstandingSubscriptionsMessage(error, t);

    return {
      message: rpcErrorMessage(
        error,
        t("admin.settings.app_links.save_failed"),
        {
          locale,
          overrides: {
            ...(fieldMessage && { "invalid-argument": fieldMessage }),
            ...(preconditionMessage && { precondition: preconditionMessage }),
          },
        }
      ),
      ok: false,
    };
  }
};
