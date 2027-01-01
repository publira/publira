import type { TenantEmailRejectionSettings as RpcTenantEmailRejectionSettings } from "@publira/api-client/admin/types";
import {
  RPC_ERROR_REASON,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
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
import { MAX_EMAIL_REJECTION_ENTRIES } from "./tenant-email-rejection-settings-shared";

/** What the tenant refuses at reader sign-up and at a reader's email change. */
export interface TenantEmailRejectionSettings {
  /** Revision of the saved row, or zero when no row has been saved. */
  revision: bigint;
  /** Whether the disposable-domain list the platform policy names applies. */
  rejectDisposableDomains: boolean;
  /** Addresses and domains, normalized by the server and in lexical order. */
  entries: string[];
}

/** What a read and a save both answer. */
interface TenantEmailRejectionSettingsData {
  settings: TenantEmailRejectionSettings;
  /**
   * Whether the platform policy names a disposable-domain list. While it does
   * not, the switch is stored and refuses nothing.
   */
  disposableDomainListAvailable: boolean;
}

export type GetTenantEmailRejectionSettingsResult =
  SettingsReadResult<TenantEmailRejectionSettingsData>;

export type UpdateTenantEmailRejectionSettingsResult = SettingsRequestResult<
  TenantEmailRejectionSettingsData,
  {
    /** The refusal of the list itself, worded for the field. */
    entriesError: string;
  }
>;

/**
 * Tag the settings screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved list visible in the same session instead of leaving
 * the previous one in the private cache.
 */
export const tenantEmailRejectionSettingsCacheTag = (
  tenantId: string
): string => tenantCacheTag(tenantId, "email-rejection-settings");

type RawTenantEmailRejectionSettings = Pick<
  RpcTenantEmailRejectionSettings,
  "entries" | "rejectDisposableDomains"
>;

const toTenantEmailRejectionSettings = (
  settings?: RawTenantEmailRejectionSettings,
  revision = 0n
): TenantEmailRejectionSettings => ({
  entries: [...(settings?.entries ?? [])],
  rejectDisposableDomains: Boolean(settings?.rejectDisposableDomains),
  revision,
});

const getTenantEmailRejectionSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetTenantEmailRejectionSettingsResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.email_rejection.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantEmailRejectionSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantEmailRejectionSettingsCacheTag(tenantId)],
    toData: (response) => ({
      disposableDomainListAvailable: response.disposableDomainListAvailable,
      settings: toTenantEmailRejectionSettings(
        response.settings,
        response.revision
      ),
    }),
  });
};

/**
 * The API answers this to a tenant administrator only, so the settings screen
 * calls it for one and renders the card read-only for anyone else without
 * asking: a refusal there says nothing the read-only notice does not.
 */
export const getTenantEmailRejectionSettings = (
  tenantId: string,
  locale: Locale
): Promise<GetTenantEmailRejectionSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantEmailRejectionSettingsForSession(tenantId, locale, sessionId)
  );

/** Replaces the whole setting: the list sent is the list stored. */
export const updateTenantEmailRejectionSettings = async (
  input: { expectedRevision: bigint; tenantId: string } & Omit<
    TenantEmailRejectionSettings,
    "revision"
  >,
  locale: Locale
): Promise<UpdateTenantEmailRejectionSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.email_rejection.save_failed"),
    refused: (error) => {
      if (rpcErrorHasReason(error, RPC_ERROR_REASON.tenantSettingsChanged)) {
        const message = t("admin.settings.email_rejection.errors.conflict");

        return { message };
      }

      // The Action checks each line by the server's rule first, so this is a
      // line the two rules read differently; the server's answer is the one
      // that stands, and it does not say which line it refused.
      if (rpcErrorHasFieldViolation(error, "settings.entries")) {
        const entriesError = t(
          "admin.settings.email_rejection.errors.entries_refused",
          { max: MAX_EMAIL_REJECTION_ENTRIES }
        );

        return { entriesError, message: entriesError };
      }
    },
    request: (options) =>
      apiClient.tenantSettings.updateTenantEmailRejectionSettings(
        {
          expectedRevision: input.expectedRevision,
          settings: {
            entries: input.entries,
            rejectDisposableDomains: input.rejectDisposableDomains,
          },
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => ({
      disposableDomainListAvailable: response.disposableDomainListAvailable,
      settings: toTenantEmailRejectionSettings(
        response.settings,
        response.revision
      ),
    }),
  });
};
