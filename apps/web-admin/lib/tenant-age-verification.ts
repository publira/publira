import { AgeVerification } from "@publira/api-client/admin/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";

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
import type { TenantAgeVerification } from "./tenant-age-verification-shared";

export type GetTenantAgeVerificationResult = SharedSettingsReadResult<{
  ageVerification: TenantAgeVerification;
}>;

export type UpdateTenantAgeVerificationResult = SettingsRequestResult<{
  ageVerification: TenantAgeVerification;
}>;

/**
 * Tag the settings screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved rule visible at once instead of leaving
 * the previous one in the shared cache.
 */
export const tenantAgeVerificationCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "age-verification");

const AGE_VERIFICATION_ENUM: Record<TenantAgeVerification, AgeVerification> = {
  none: AgeVerification.NONE,
  r15_and_r18: AgeVerification.R15_AND_R18,
  r18: AgeVerification.R18,
};

/**
 * `AGE_VERIFICATION_UNSPECIFIED` names no rule, so it resolves to nothing
 * rather than to `none`: a response that answered with the enum's zero value is
 * a read that failed to say anything, and reporting it as "no age is proven"
 * would put that in front of an operator as the tenant's own choice.
 */
const toTenantAgeVerification = (
  ageVerification: AgeVerification | undefined
): TenantAgeVerification | undefined =>
  findEnumValue(AGE_VERIFICATION_ENUM, ageVerification);

const getTenantAgeVerificationForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<GetTenantAgeVerificationResult>> => {
  "use cache";

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.age_verification.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantAgeVerification(
        {
          tenant: { tenantId },
        },
        options
      ),
    tags: [tenantAgeVerificationCacheTag(tenantId)],
    toData: (response) => {
      const ageVerification = toTenantAgeVerification(response.ageVerification);

      if (ageVerification === undefined) {
        return;
      }

      return { ageVerification };
    },
  });
};

export const getTenantAgeVerification =
  (): Promise<GetTenantAgeVerificationResult> =>
    settleSharedSettingsRead(getTenantAgeVerificationForTenant);

export const updateTenantAgeVerification = async (
  input: { tenantId: string; ageVerification: TenantAgeVerification },
  locale: Locale
): Promise<UpdateTenantAgeVerificationResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.age_verification.save_failed"),
    request: (options) =>
      apiClient.tenantSettings.updateTenantAgeVerification(
        {
          ageVerification: AGE_VERIFICATION_ENUM[input.ageVerification],
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => {
      const saved = toTenantAgeVerification(response.ageVerification);

      if (saved === undefined) {
        return;
      }

      return { ageVerification: saved };
    },
  });
};
