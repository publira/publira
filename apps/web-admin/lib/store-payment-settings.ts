import type {
  TenantAppStorePaymentSettings as RpcTenantAppStorePaymentSettings,
  TenantGooglePlayPaymentSettings as RpcTenantGooglePlayPaymentSettings,
  TenantStorePaymentSettings as RpcTenantStorePaymentSettings,
  TenantStoreProduct as RpcTenantStoreProduct,
} from "@publira/api-client/admin/types";
import { AppPurchaseRoute } from "@publira/api-client/admin/types";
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
import { findEnumValue } from "@publira/utils/enum-table";
import { cacheTag } from "next/cache";

import { apiClient, withSessionHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { getAccessToken } from "./session";
import { stepUpCallOptions } from "./step-up";
import type {
  AppPurchaseRouteValue,
  TenantStorePaymentSettings,
} from "./store-payment-settings-shared";
import { mapSubscriptionPlan } from "./subscription-plan";
import type { SubscriptionPlanItem } from "./subscription-plan-shared";

export type {
  AppPurchaseRouteValue,
  TenantStorePaymentSettings,
} from "./store-payment-settings-shared";

const APP_PURCHASE_ROUTE_ENUM: Record<AppPurchaseRouteValue, AppPurchaseRoute> =
  {
    external_checkout: AppPurchaseRoute.EXTERNAL_CHECKOUT,
    store: AppPurchaseRoute.STORE,
  };

export interface StoreKeyUpdate {
  /** A `SecretUpdateMode` value. */
  mode: number;
  value: string;
}

export interface UpdateTenantStorePaymentSettingsInput {
  tenantId: string;
  appPurchaseRoute: AppPurchaseRouteValue;
  appStore: {
    enabled: boolean;
    issuerId: string;
    keyId: string;
    privateKey: StoreKeyUpdate;
  };
  googlePlay: {
    enabled: boolean;
    serviceAccountKey: StoreKeyUpdate;
  };
}

export type StorePaymentSettingsField =
  | "appPurchaseRoute"
  | "issuerId"
  | "keyId"
  | "privateKey"
  | "serviceAccountKey";

export type StorePaymentSettingsFieldErrors = Partial<
  Record<StorePaymentSettingsField, string>
>;

export type TenantStorePaymentSettingsResult =
  | { ok: true; settings: TenantStorePaymentSettings }
  | {
      ok: false;
      message: string;
      fieldErrors?: StorePaymentSettingsFieldErrors;
      /** Set by the read only; the update path throws instead. */
      requiresSignIn?: boolean;
    };

export interface TenantStoreProduct {
  productId: string;
  /** In the minor unit of `currency`. */
  price: number;
  /** ISO 4217 code of the tenant currency `price` is in. */
  currency: string;
  episodeCount: number;
  /** The pack of coins the product sells; absent on the product of a price. */
  coinPack?: { bonusCoins: number; coins: number };
  /** Whether the product is one of a tip amount, `tip_` and the amount. */
  tip: boolean;
}

export type TenantStoreProductsResult =
  | {
      ok: true;
      products: TenantStoreProduct[];
      /**
       * The plans the app sells as a subscription in a store, in the order
       * they were created: those naming a product in at least one.
       */
      subscriptionPlans: SubscriptionPlanItem[];
    }
  | { ok: false; message: string; requiresSignIn?: boolean };

/**
 * The store settings read carries this tag. The app links write clears it too,
 * because a store is ready only once the app it sells in is named there.
 */
export const tenantStorePaymentSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "store-payment-settings");

/**
 * The generated fields {@link toTenantStorePaymentSettings} reads, so a proto
 * rename fails here rather than showing an empty hint.
 */
type RawAppStore = Pick<
  RpcTenantAppStorePaymentSettings,
  | "bundleIdentifier"
  | "enabled"
  | "issuerId"
  | "keyId"
  | "privateKeyConfigured"
  | "privateKeyHint"
  | "ready"
>;

type RawGooglePlay = Pick<
  RpcTenantGooglePlayPaymentSettings,
  | "enabled"
  | "packageName"
  | "ready"
  | "serviceAccountEmail"
  | "serviceAccountKeyConfigured"
  | "serviceAccountKeyHint"
>;

type RawStorePaymentSettings = Pick<
  RpcTenantStorePaymentSettings,
  "appPurchaseRoute" | "appStore" | "googlePlay"
>;

type RawStoreProduct = Pick<
  RpcTenantStoreProduct,
  "coinPack" | "currency" | "episodeCount" | "price" | "productId" | "tip"
>;

const toAppStore = (
  store?: RawAppStore
): TenantStorePaymentSettings["appStore"] => ({
  bundleIdentifier: store?.bundleIdentifier ?? "",
  enabled: Boolean(store?.enabled),
  issuerId: store?.issuerId ?? "",
  keyId: store?.keyId ?? "",
  privateKeyConfigured: Boolean(store?.privateKeyConfigured),
  privateKeyHint: store?.privateKeyHint ?? "",
  ready: Boolean(store?.ready),
});

const toGooglePlay = (
  store?: RawGooglePlay
): TenantStorePaymentSettings["googlePlay"] => ({
  enabled: Boolean(store?.enabled),
  packageName: store?.packageName ?? "",
  ready: Boolean(store?.ready),
  serviceAccountEmail: store?.serviceAccountEmail ?? "",
  serviceAccountKeyConfigured: Boolean(store?.serviceAccountKeyConfigured),
  serviceAccountKeyHint: store?.serviceAccountKeyHint ?? "",
});

const toTenantStorePaymentSettings = (
  settings?: RawStorePaymentSettings
): TenantStorePaymentSettings => ({
  appPurchaseRoute:
    findEnumValue(APP_PURCHASE_ROUTE_ENUM, settings?.appPurchaseRoute) ??
    "external_checkout",
  appStore: toAppStore(settings?.appStore),
  googlePlay: toGooglePlay(settings?.googlePlay),
});

const toTenantStoreProduct = (
  product: RawStoreProduct
): TenantStoreProduct => ({
  coinPack: product.coinPack
    ? {
        bonusCoins: product.coinPack.bonusCoins ?? 0,
        coins: product.coinPack.coins ?? 0,
      }
    : undefined,
  currency: product.currency ?? "",
  episodeCount: product.episodeCount ?? 0,
  price: product.price ?? 0,
  productId: product.productId ?? "",
  tip: product.tip ?? false,
});

const getTenantStorePaymentSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantStorePaymentSettingsResult>> => {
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

  cacheTag(tenantStorePaymentSettingsCacheTag(normalizedTenantId));

  try {
    const response =
      await apiClient.paymentSettings.getTenantStorePaymentSettings(
        { tenant: { tenantId: normalizedTenantId } },
        withSessionHeaders(sessionId)
      );

    return {
      ok: true,
      settings: toTenantStorePaymentSettings(response.settings),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(
        error,
        t("admin.settings.store_payment.load_failed"),
        { locale }
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const getTenantStorePaymentSettings = async (
  tenantId: string,
  locale: Locale
): Promise<TenantStorePaymentSettingsResult> =>
  settleCachedRead(
    await getTenantStorePaymentSettingsForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
  );

/** The fields the API refused, in the words the form uses for them. */
const refusedFieldErrors = (
  cause: unknown,
  t: Awaited<ReturnType<typeof getMessagesFor>>
): StorePaymentSettingsFieldErrors | undefined => {
  const fieldErrors: StorePaymentSettingsFieldErrors = {};

  if (rpcErrorHasFieldViolation(cause, "app_store.issuer_id")) {
    fieldErrors.issuerId = t(
      "admin.settings.store_payment.validation.issuer_id_invalid"
    );
  }

  if (rpcErrorHasFieldViolation(cause, "app_store.key_id")) {
    fieldErrors.keyId = t(
      "admin.settings.store_payment.validation.key_id_invalid"
    );
  }

  if (rpcErrorHasFieldViolation(cause, "app_store.private_key")) {
    fieldErrors.privateKey = t(
      "admin.settings.store_payment.validation.private_key_invalid"
    );
  }

  if (rpcErrorHasFieldViolation(cause, "google_play.service_account_key")) {
    fieldErrors.serviceAccountKey = t(
      "admin.settings.store_payment.validation.service_account_key_invalid"
    );
  }

  return Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined;
};

/**
 * The refusal of removing the key of a store that still bills subscriptions,
 * placed on that store's key with how many it bills.
 */
const outstandingSubscriptionsFieldErrors = (
  cause: unknown,
  t: Awaited<ReturnType<typeof getMessagesFor>>
): StorePaymentSettingsFieldErrors | undefined => {
  const appStore = RPC_ERROR_REASON.appStoreSubscriptionsOutstanding;

  if (rpcErrorHasReason(cause, appStore)) {
    const count = rpcErrorReasonMetadataNumber(
      cause,
      appStore,
      RPC_ERROR_METADATA.subscriptionCount
    );

    return {
      privateKey: t(
        "admin.settings.store_payment.validation.app_store_subscriptions_outstanding",
        { count: count ?? 0 }
      ),
    };
  }

  const googlePlay = RPC_ERROR_REASON.googlePlaySubscriptionsOutstanding;

  if (rpcErrorHasReason(cause, googlePlay)) {
    const count = rpcErrorReasonMetadataNumber(
      cause,
      googlePlay,
      RPC_ERROR_METADATA.subscriptionCount
    );

    return {
      serviceAccountKey: t(
        "admin.settings.store_payment.validation.google_play_subscriptions_outstanding",
        { count: count ?? 0 }
      ),
    };
  }

  return undefined;
};

export const updateTenantStorePaymentSettings = async (
  input: UpdateTenantStorePaymentSettingsInput,
  locale: Locale
): Promise<TenantStorePaymentSettingsResult> => {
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
      await apiClient.paymentSettings.updateTenantStorePaymentSettings(
        {
          appPurchaseRoute: APP_PURCHASE_ROUTE_ENUM[input.appPurchaseRoute],
          appStore: {
            enabled: input.appStore.enabled,
            issuerId: input.appStore.issuerId,
            keyId: input.appStore.keyId,
            privateKey: input.appStore.privateKey.value,
            privateKeyUpdateMode: input.appStore.privateKey.mode,
          },
          googlePlay: {
            enabled: input.googlePlay.enabled,
            serviceAccountKey: input.googlePlay.serviceAccountKey.value,
            serviceAccountKeyUpdateMode:
              input.googlePlay.serviceAccountKey.mode,
          },
          tenant: { tenantId: normalizedTenantId },
        },
        await stepUpCallOptions(sessionId)
      );

    return {
      ok: true,
      settings: toTenantStorePaymentSettings(response.settings),
    };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const fieldErrors =
      refusedFieldErrors(error, t) ??
      outstandingSubscriptionsFieldErrors(error, t);

    if (fieldErrors) {
      return { fieldErrors, message: t("errors.validation"), ok: false };
    }

    // The other precondition this RPC has: the store route with no ready store.
    if (rpcErrorDisposition(error) === "precondition") {
      return {
        fieldErrors: {
          appPurchaseRoute: t(
            "admin.settings.store_payment.validation.route_requires_ready_store"
          ),
        },
        message: t("errors.validation"),
        ok: false,
      };
    }

    return {
      message: rpcErrorMessage(
        error,
        t("admin.settings.store_payment.save_failed"),
        { locale }
      ),
      ok: false,
    };
  }
};

/**
 * The store products the catalog and the subscription plans need. Read
 * uncached: it follows every price change of every episode, and no episode
 * write clears a tag for it.
 */
export const listTenantStoreProducts = async (
  tenantId: string,
  locale: Locale
): Promise<TenantStoreProductsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: !sessionId,
    };
  }

  try {
    const response = await apiClient.paymentSettings.listTenantStoreProducts(
      { tenant: { tenantId: normalizedTenantId } },
      withSessionHeaders(sessionId)
    );

    return {
      ok: true,
      products: response.products.map(toTenantStoreProduct),
      subscriptionPlans: response.subscriptionPlans.flatMap((plan) =>
        plan.appStoreProductId || plan.googlePlayProductId
          ? [mapSubscriptionPlan(plan)]
          : []
      ),
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("admin.settings.store_products.load_failed"),
        { locale }
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
    };
  }
};
