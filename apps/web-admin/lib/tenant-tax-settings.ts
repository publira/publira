import type { TenantTaxSettings as RpcTenantTaxSettings } from "@publira/api-client/admin/types";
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

/**
 * What the tenant states about the tax its prices include, and what its
 * receipts and royalty statements name. Rates are in basis points, 1000 for
 * 10%, and `null` where none is set.
 */
export interface TenantTaxSettings {
  taxRateBps: number | null;
  /**
   * RFC 3339: when the rate in effect was saved, which is when it started to
   * apply. Empty while the tenant has never set one.
   */
  taxRateAppliesFrom: string;
  withholdingRateBps: number | null;
  /** Empty where none is entered. */
  invoiceLegalName: string;
  /** Empty where none is entered. */
  invoiceRegistrationNumber: string;
}

/** What a save writes: every field, `applies_from` being the server's. */
export type TenantTaxSettingsInput = Omit<
  TenantTaxSettings,
  "taxRateAppliesFrom"
>;

export type TenantTaxSettingsResult = SharedSettingsReadResult<{
  settings: TenantTaxSettings;
}>;

/** Refusals worded for the field each belongs to. */
export type TenantTaxSettingsFieldErrors = Partial<
  Record<keyof TenantTaxSettingsInput, string>
>;

export type UpdateTenantTaxSettingsResult = SettingsRequestResult<
  { settings: TenantTaxSettings },
  { fieldErrors: TenantTaxSettingsFieldErrors }
>;

/**
 * Tag the settings screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved settings visible at once instead of
 * leaving the previous ones in the shared cache.
 */
export const tenantTaxSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "tax-settings");

type RawTenantTaxSettings = Pick<
  RpcTenantTaxSettings,
  | "invoiceLegalName"
  | "invoiceRegistrationNumber"
  | "taxRate"
  | "withholdingRateBps"
>;

const toTenantTaxSettings = (
  settings?: RawTenantTaxSettings
): TenantTaxSettings => ({
  invoiceLegalName: settings?.invoiceLegalName ?? "",
  invoiceRegistrationNumber: settings?.invoiceRegistrationNumber ?? "",
  taxRateAppliesFrom: settings?.taxRate?.appliesFrom ?? "",
  taxRateBps: settings?.taxRate?.rateBps ?? null,
  withholdingRateBps: settings?.withholdingRateBps ?? null,
});

const getTenantTaxSettingsForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<TenantTaxSettingsResult>> => {
  "use cache";

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.tax.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantTaxSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantTaxSettingsCacheTag(tenantId)],
    toData: (response) => ({
      settings: toTenantTaxSettings(response.settings),
    }),
  });
};

/** Every member of staff reads the settings; a tenant admin alone saves them. */
export const getTenantTaxSettings = (): Promise<TenantTaxSettingsResult> =>
  settleSharedSettingsRead(getTenantTaxSettingsForTenant);

/** The API's field paths, by the field of the card each names. */
const REFUSABLE_FIELDS = [
  ["taxRateBps", "tax_rate_bps"],
  ["withholdingRateBps", "withholding_rate_bps"],
  ["invoiceLegalName", "invoice_legal_name"],
  ["invoiceRegistrationNumber", "invoice_registration_number"],
] as const satisfies readonly (readonly [
  keyof TenantTaxSettingsInput,
  string,
])[];

/**
 * Which field the API refused. The Action reads each one by the server's rule
 * first, so a refused field is one the two rules read differently; the
 * server's answer is the one that stands.
 */
const refusedField = (
  cause: unknown
): keyof TenantTaxSettingsInput | undefined =>
  REFUSABLE_FIELDS.find(([, path]) =>
    rpcErrorHasFieldViolation(cause, path)
  )?.[0];

/** Writes every field; an empty one clears it, and an unset rate sets none. */
export const updateTenantTaxSettings = async (
  input: { tenantId: string } & TenantTaxSettingsInput,
  locale: Locale
): Promise<UpdateTenantTaxSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.tax.save_failed"),
    refused: (error) => {
      const refused = refusedField(error);

      if (refused) {
        const message = t("admin.settings.tax.errors.refused");

        return { message, fieldErrors: { [refused]: message } };
      }
    },
    request: (options) =>
      apiClient.tenantSettings.updateTenantTaxSettings(
        {
          invoiceLegalName: input.invoiceLegalName,
          invoiceRegistrationNumber: input.invoiceRegistrationNumber,
          taxRateBps: input.taxRateBps ?? undefined,
          tenant: { tenantId: input.tenantId },
          withholdingRateBps: input.withholdingRateBps ?? undefined,
        },
        options
      ),
    toData: (response) => ({
      settings: toTenantTaxSettings(response.settings),
    }),
  });
};
