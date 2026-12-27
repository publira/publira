import type { TenantSignUpSettings as RpcTenantSignUpSettings } from "@publira/api-client/admin/types";
import { rpcErrorHasFieldViolation } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import {
  readSettings,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";
import { MAX_SIGN_UP_CLOSED_MESSAGE_LENGTH } from "./tenant-sign-up-settings-shared";

/** Whether the tenant takes new readers, and what its site says if not. */
export interface TenantSignUpSettings {
  /**
   * Plain text the storefront shows while sign-up is closed; empty for the
   * storefront's own copy. Kept while sign-up is open.
   */
  closedMessage: string;
  signUpOpen: boolean;
}

export type GetTenantSignUpSettingsResult = SettingsReadResult<{
  settings: TenantSignUpSettings;
}>;

export type UpdateTenantSignUpSettingsResult = SettingsRequestResult<
  { settings: TenantSignUpSettings },
  {
    /** The server refused the message, worded for the field. */
    closedMessageError: string;
  }
>;

/**
 * Tag the settings screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved values visible in the same session instead of leaving
 * the previous ones in the private cache.
 */
export const tenantSignUpSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "sign-up-settings");

type RawTenantSignUpSettings = Pick<
  RpcTenantSignUpSettings,
  "closedMessage" | "signUpOpen"
>;

/**
 * `undefined` for a response that carries no settings. That is a read that
 * failed to say anything, and reporting it as "open" would put that in front
 * of an operator as the tenant's own choice.
 */
const toTenantSignUpSettings = (
  settings: RawTenantSignUpSettings | undefined
): TenantSignUpSettings | undefined =>
  settings
    ? { closedMessage: settings.closedMessage, signUpOpen: settings.signUpOpen }
    : undefined;

const getTenantSignUpSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetTenantSignUpSettingsResult>> => {
  "use cache: private";

  return await readSettings({
    locale,
    sessionId,
    failed: (t) => t("admin.settings.sign_up.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantSignUpSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantSignUpSettingsCacheTag(tenantId)],
    toData: (response) => {
      const settings = toTenantSignUpSettings(response.settings);

      if (!settings) {
        return;
      }

      return { settings };
    },
  });
};

export const getTenantSignUpSettings = (
  tenantId: string,
  locale: Locale
): Promise<GetTenantSignUpSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantSignUpSettingsForSession(tenantId, locale, sessionId)
  );

export const updateTenantSignUpSettings = (
  input: { tenantId: string } & TenantSignUpSettings,
  locale: Locale
): Promise<UpdateTenantSignUpSettingsResult> =>
  requestSettings({
    locale,
    failed: (t) => t("admin.settings.sign_up.save_failed"),
    refused: (error, t) => {
      if (rpcErrorHasFieldViolation(error, "settings.closed_message")) {
        const closedMessageError = t(
          "admin.settings.sign_up.validation.message_too_long",
          { max: MAX_SIGN_UP_CLOSED_MESSAGE_LENGTH }
        );

        return { closedMessageError, message: closedMessageError };
      }
    },
    request: (options) =>
      apiClient.tenantSettings.updateTenantSignUpSettings(
        {
          settings: {
            closedMessage: input.closedMessage,
            signUpOpen: input.signUpOpen,
          },
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => {
      const settings = toTenantSignUpSettings(response.settings);

      if (!settings) {
        return;
      }

      return { settings };
    },
  });
