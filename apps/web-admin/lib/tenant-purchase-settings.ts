import type { TenantPurchaseSettings as RpcTenantPurchaseSettings } from "@publira/api-client/admin/types";
import { rpcErrorHasFieldViolation } from "@publira/api-client/errors";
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
import type { SurfaceAvailabilityValue } from "./surface-availability";
import {
  SURFACE_AVAILABILITY_ENUM,
  toSurfaceAvailabilityValue,
} from "./surface-availability-enum";
import { MAX_TIP_AMOUNTS } from "./tenant-tip-settings-shared";

/**
 * Whether readers may tip the Authors of an episode, and the amounts they may
 * give, in the minor unit of the tenant's currency and in ascending order.
 */
export interface TenantTipSettings {
  enabled: boolean;
  amounts: number[];
}

/**
 * Where the tenant's episodes may be bought unless a series or an episode
 * states otherwise, the store listings of its app, and the tips it takes. A
 * store address is empty where the app has no listing there.
 */
export interface TenantPurchaseSettings {
  purchaseAvailability: SurfaceAvailabilityValue;
  appStoreUrl: string;
  googlePlayUrl: string;
  tips: TenantTipSettings;
}

export type GetTenantPurchaseSettingsResult = SharedSettingsReadResult<{
  settings: TenantPurchaseSettings;
}>;

export type UpdateTenantPurchaseSettingsResult = SettingsRequestResult<
  { settings: TenantPurchaseSettings },
  {
    /** The server refused the tip amounts, worded for the field. */
    tipAmountsError: string;
  }
>;

/**
 * Tag the reads of the tenant default carry — the payments screen and the
 * series and episode forms that name it — so a save reaches all of them in
 * the same session.
 */
export const tenantPurchaseSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "purchase-settings");

type RawTenantPurchaseSettings = Pick<
  RpcTenantPurchaseSettings,
  "appStoreUrl" | "googlePlayUrl" | "purchaseAvailability" | "tips"
>;

/**
 * The API never answers the unspecified value and always answers the tips, so
 * an answer missing either is a read that said nothing, not the tenant's
 * choice: a form would otherwise open on a value the next save writes over the
 * stored one.
 */
const toTenantPurchaseSettings = (
  settings: RawTenantPurchaseSettings | undefined
): TenantPurchaseSettings | undefined => {
  const purchaseAvailability = toSurfaceAvailabilityValue(
    settings?.purchaseAvailability
  );

  if (!purchaseAvailability || !settings?.tips) {
    return;
  }

  return {
    purchaseAvailability,
    appStoreUrl: settings.appStoreUrl,
    googlePlayUrl: settings.googlePlayUrl,
    tips: {
      amounts: [...settings.tips.amounts],
      enabled: settings.tips.enabled,
    },
  };
};

const getTenantPurchaseSettingsForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<GetTenantPurchaseSettingsResult>> => {
  "use cache";

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.purchase.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantPurchaseSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantPurchaseSettingsCacheTag(tenantId)],
    toData: (response) => {
      const settings = toTenantPurchaseSettings(response.settings);

      if (settings === undefined) {
        return;
      }

      return { settings };
    },
  });
};

export const getTenantPurchaseSettings =
  (): Promise<GetTenantPurchaseSettingsResult> =>
    settleSharedSettingsRead(getTenantPurchaseSettingsForTenant);

/** The refusal of the tip amounts at `field` of the request, for the form's own. */
const refusedTipAmounts = async (
  cause: unknown,
  field: string,
  locale: Locale
): Promise<{ message: string; tipAmountsError: string } | undefined> => {
  const t = await getMessagesFor(locale);

  if (!rpcErrorHasFieldViolation(cause, field)) {
    return;
  }

  const tipAmountsError = t("admin.settings.tips.errors.amounts_refused", {
    max: MAX_TIP_AMOUNTS,
  });

  return { message: tipAmountsError, tipAmountsError };
};

/** The refusal of a store address the form passed, naming the store. */
const refusedStoreUrlMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasFieldViolation(cause, "settings.app_store_url")) {
    return t("admin.settings.purchase.validation.app_store_url_invalid");
  }

  if (rpcErrorHasFieldViolation(cause, "settings.google_play_url")) {
    return t("admin.settings.purchase.validation.google_play_url_invalid");
  }

  return undefined;
};

/** The settings the API stored, or `undefined` for an answer that names none. */
const toPurchaseSettingsData = (response: {
  settings?: RawTenantPurchaseSettings;
}): { settings: TenantPurchaseSettings } | undefined => {
  const settings = toTenantPurchaseSettings(response.settings);

  return settings && { settings };
};

/**
 * Writes where episodes are sold and the store addresses. The tips are left
 * out, which the API reads as keeping them as they are.
 */
export const updateTenantPurchaseSettings = async (
  input: { tenantId: string } & Omit<TenantPurchaseSettings, "tips">,
  locale: Locale
): Promise<UpdateTenantPurchaseSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.purchase.save_failed"),
    overrides: async (error) => ({
      "invalid-argument": await refusedStoreUrlMessage(error, locale),
    }),
    request: (options) =>
      apiClient.tenantSettings.updateTenantPurchaseSettings(
        {
          settings: {
            appStoreUrl: input.appStoreUrl,
            googlePlayUrl: input.googlePlayUrl,
            purchaseAvailability:
              SURFACE_AVAILABILITY_ENUM[input.purchaseAvailability],
          },
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: toPurchaseSettingsData,
  });
};

/**
 * Writes the tips alone, so the save cannot carry back the other purchase
 * settings as they were before another member of staff changed them.
 */
export const updateTenantTipSettings = async (
  input: { tenantId: string; tips: TenantTipSettings },
  locale: Locale
): Promise<UpdateTenantPurchaseSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.tips.save_failed"),
    refused: (error) => refusedTipAmounts(error, "tips.amounts", locale),
    request: (options) =>
      apiClient.tenantSettings.updateTenantTipSettings(
        {
          tenant: { tenantId: input.tenantId },
          tips: { amounts: input.tips.amounts, enabled: input.tips.enabled },
        },
        options
      ),
    toData: toPurchaseSettingsData,
  });
};
