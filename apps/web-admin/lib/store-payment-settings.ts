import type {
  TenantAppStorePaymentSettings as RpcTenantAppStorePaymentSettings,
  TenantGooglePlayPaymentSettings as RpcTenantGooglePlayPaymentSettings,
  TenantStorePaymentSettings as RpcTenantStorePaymentSettings,
  TenantStoreProduct as RpcTenantStoreProduct,
} from "@publira/api-client/admin/types";
import { AppPurchaseRoute } from "@publira/api-client/admin/types";
import {
  RPC_ERROR_METADATA,
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
  rpcErrorReasonMetadataNumber,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { getMessagesFor } from "./messages";
import type { SecretKeyUpdate } from "./secret-key-form";
import {
  readSettings,
  readSettingsUncached,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";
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

export interface UpdateTenantStorePaymentSettingsInput {
  tenantId: string;
  appPurchaseRoute: AppPurchaseRouteValue;
  appStore: {
    enabled: boolean;
    issuerId: string;
    keyId: string;
    privateKey: SecretKeyUpdate;
  };
  googlePlay: {
    enabled: boolean;
    serviceAccountKey: SecretKeyUpdate;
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

export type GetTenantStorePaymentSettingsResult = SettingsReadResult<{
  settings: TenantStorePaymentSettings;
}>;

export type UpdateTenantStorePaymentSettingsResult = SettingsRequestResult<
  { settings: TenantStorePaymentSettings },
  {
    fieldErrors: StorePaymentSettingsFieldErrors;
  }
>;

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

export type TenantStoreProductsResult = SettingsReadResult<{
  products: TenantStoreProduct[];
  /**
   * The plans the app sells as a subscription in a store, in the order they
   * were created: those naming a product in at least one.
   */
  subscriptionPlans: SubscriptionPlanItem[];
}>;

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
): Promise<CachedRead<GetTenantStorePaymentSettingsResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.store_payment.load_failed"),
    request: (options) =>
      apiClient.paymentSettings.getTenantStorePaymentSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantStorePaymentSettingsCacheTag(tenantId)],
    toData: (response) => ({
      settings: toTenantStorePaymentSettings(response.settings),
    }),
  });
};

export const getTenantStorePaymentSettings = (
  tenantId: string,
  locale: Locale
): Promise<GetTenantStorePaymentSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantStorePaymentSettingsForSession(tenantId, locale, sessionId)
  );

/** The fields the API refused, in the words the form uses for them. */
const refusedFieldErrors = async (
  cause: unknown,
  locale: Locale
): Promise<StorePaymentSettingsFieldErrors | undefined> => {
  const t = await getMessagesFor(locale);

  const fieldErrors: StorePaymentSettingsFieldErrors = {};

  if (rpcErrorHasFieldViolation(cause, "app_store.issuer_id")) {
    fieldErrors.issuerId = t(
      "admin.settings.store_payment.errors.issuer_id_invalid"
    );
  }

  if (rpcErrorHasFieldViolation(cause, "app_store.key_id")) {
    fieldErrors.keyId = t("admin.settings.store_payment.errors.key_id_invalid");
  }

  if (rpcErrorHasFieldViolation(cause, "app_store.private_key")) {
    fieldErrors.privateKey = t(
      "admin.settings.store_payment.errors.private_key_invalid"
    );
  }

  if (rpcErrorHasFieldViolation(cause, "google_play.service_account_key")) {
    fieldErrors.serviceAccountKey = t(
      "admin.settings.store_payment.errors.service_account_key_invalid"
    );
  }

  return Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined;
};

/**
 * The refusal of removing the key of a store that still bills subscriptions,
 * placed on that store's key with how many it bills.
 */
const outstandingSubscriptionsFieldErrors = async (
  cause: unknown,
  locale: Locale
): Promise<StorePaymentSettingsFieldErrors | undefined> => {
  const t = await getMessagesFor(locale);

  const appStore = RPC_ERROR_REASON.appStoreSubscriptionsOutstanding;

  if (rpcErrorHasReason(cause, appStore)) {
    const count = rpcErrorReasonMetadataNumber(
      cause,
      appStore,
      RPC_ERROR_METADATA.subscriptionCount
    );

    return {
      privateKey: t(
        "admin.settings.store_payment.errors.app_store_subscriptions_outstanding",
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
        "admin.settings.store_payment.errors.google_play_subscriptions_outstanding",
        { count: count ?? 0 }
      ),
    };
  }

  return undefined;
};

export const updateTenantStorePaymentSettings = async (
  input: UpdateTenantStorePaymentSettingsInput,
  locale: Locale
): Promise<UpdateTenantStorePaymentSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.store_payment.save_failed"),
    refused: async (error) => {
      const fieldErrors =
        (await refusedFieldErrors(error, locale)) ??
        (await outstandingSubscriptionsFieldErrors(error, locale));

      if (fieldErrors) {
        return { fieldErrors, message: t("errors.validation") };
      }

      // The other precondition this RPC has: the store route with no ready store.
      if (rpcErrorDisposition(error) === "precondition") {
        return {
          fieldErrors: {
            appPurchaseRoute: t(
              "admin.settings.store_payment.errors.route_requires_ready_store"
            ),
          },
          message: t("errors.validation"),
        };
      }
    },
    request: (options) =>
      apiClient.paymentSettings.updateTenantStorePaymentSettings(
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
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    stepUp: true,
    toData: (response) => ({
      settings: toTenantStorePaymentSettings(response.settings),
    }),
  });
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
  const t = await getMessagesFor(locale);

  return readSettingsUncached({
    locale,
    failed: t("admin.settings.store_products.load_failed"),
    request: (options) =>
      apiClient.paymentSettings.listTenantStoreProducts(
        { tenant: { tenantId } },
        options
      ),
    toData: (response) => ({
      products: response.products.map(toTenantStoreProduct),
      subscriptionPlans: response.subscriptionPlans.flatMap((plan) =>
        plan.appStoreProductId || plan.googlePlayProductId
          ? [mapSubscriptionPlan(plan)]
          : []
      ),
    }),
  });
};
