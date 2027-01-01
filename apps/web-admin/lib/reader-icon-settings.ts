import { ReaderIconPolicy } from "@publira/api-client/admin/types";
import type { ReaderIconPreset } from "@publira/api-client/admin/types";
import {
  RPC_ERROR_REASON,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import {
  mentionsAnimatedImage,
  mentionsIconRejection,
  mentionsStorageNotConfigured,
} from "./image-rejection";
import { toIconVariants } from "./image-variant";
import type { IconVariantItem } from "./image-variant";
import { getMessagesFor } from "./messages";
import { READER_ICON_PRESET_LIMIT } from "./reader-icon-settings-shared";
import type { TenantReaderIconPolicy } from "./reader-icon-settings-shared";
import {
  readSharedSettings,
  requestSettings,
  settleSharedSettingsRead,
} from "./settings-request";
import type {
  SharedSettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";

export type GetTenantReaderIconPolicyResult = SharedSettingsReadResult<{
  policy: TenantReaderIconPolicy;
}>;

export type UpdateTenantReaderIconPolicyResult = SettingsRequestResult<{
  policy: TenantReaderIconPolicy;
}>;

/** An icon the tenant offers its readers to pick. */
export interface ReaderIconPresetItem {
  id: string;
  /** The stored renditions, largest first. */
  variants: IconVariantItem[];
}

export type ListReaderIconPresetsResult = SharedSettingsReadResult<{
  presets: ReaderIconPresetItem[];
}>;

export type ReaderIconPresetWriteResult = SettingsRequestResult;

/**
 * Tag the reader icon tab's cached policy read carries, so `updateTag` in the
 * Server Action makes the saved choice visible at once instead of
 * leaving the previous one in the shared cache.
 */
export const tenantReaderIconPolicyCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "reader-icon-policy");

/** Tag the preset gallery's cached read carries, dropped by every preset write. */
export const tenantReaderIconPresetsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "reader-icon-presets");

const READER_ICON_POLICY_ENUM: Record<
  TenantReaderIconPolicy,
  ReaderIconPolicy
> = {
  disabled: ReaderIconPolicy.DISABLED,
  preset: ReaderIconPolicy.PRESET,
  upload: ReaderIconPolicy.UPLOAD,
};

/**
 * `READER_ICON_POLICY_UNSPECIFIED` names no policy, so it resolves to nothing
 * rather than to `upload`: the API never answers it for a stored choice, and
 * reporting it as one would put a guess in front of the operator as the
 * tenant's own setting.
 */
const toTenantReaderIconPolicy = (
  policy: ReaderIconPolicy | undefined
): TenantReaderIconPolicy | undefined =>
  findEnumValue(READER_ICON_POLICY_ENUM, policy);

/** The generated `ReaderIconPreset` fields {@link toReaderIconPresetItem} reads. */
type RawReaderIconPreset = Pick<ReaderIconPreset, "id" | "variants">;

const toReaderIconPresetItem = (
  preset: RawReaderIconPreset
): ReaderIconPresetItem => ({
  id: preset.id,
  variants: toIconVariants(preset.variants),
});

const getTenantReaderIconPolicyForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<GetTenantReaderIconPolicyResult>> => {
  "use cache";

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.reader_icons.policy.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantReaderIconPolicy(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantReaderIconPolicyCacheTag(tenantId)],
    toData: (response) => {
      const policy = toTenantReaderIconPolicy(response.policy);

      if (policy === undefined) {
        return;
      }

      return { policy };
    },
  });
};

export const getTenantReaderIconPolicy =
  (): Promise<GetTenantReaderIconPolicyResult> =>
    settleSharedSettingsRead(getTenantReaderIconPolicyForTenant);

const listReaderIconPresetsForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<ListReaderIconPresetsResult>> => {
  "use cache";

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.reader_icons.presets.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.listReaderIconPresets(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantReaderIconPresetsCacheTag(tenantId)],
    toData: (response) => ({
      presets: response.presets.map(toReaderIconPresetItem),
    }),
  });
};

export const listReaderIconPresets = (): Promise<ListReaderIconPresetsResult> =>
  settleSharedSettingsRead(listReaderIconPresetsForTenant);

export const updateTenantReaderIconPolicy = async (
  input: { policy: TenantReaderIconPolicy; tenantId: string },
  locale: Locale
): Promise<UpdateTenantReaderIconPolicyResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.reader_icons.policy.save_failed"),

    request: (options) =>
      apiClient.tenantSettings.updateTenantReaderIconPolicy(
        {
          policy: READER_ICON_POLICY_ENUM[input.policy],
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => {
      const saved = toTenantReaderIconPolicy(response.policy);

      if (saved === undefined) {
        return;
      }

      return { policy: saved };
    },
  });
};

/**
 * A `failed_precondition` refusal of a preset upload names one of two causes,
 * each only someone else can clear: the platform has no object store, or the
 * tenant holds as many presets as it may.
 */
const uploadPreconditionMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  if (mentionsStorageNotConfigured(cause)) {
    return t("admin.errors.storage_not_configured");
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.readerIconPresetLimit)) {
    return t("admin.settings.reader_icons.presets.errors.limit_reached", {
      limit: READER_ICON_PRESET_LIMIT,
    });
  }

  return undefined;
};

/**
 * The upload's refusals are worded here rather than taken from the server,
 * which answers in English. An image the server cannot cut a large enough
 * square from is refused on `icon_data`, or on `icon_crop` when the rectangle
 * is at fault; the console sends no rectangle, so both mean the image itself.
 */
export const uploadReaderIconPreset = async (
  input: { iconContentType: string; iconData: Uint8Array; tenantId: string },
  locale: Locale
): Promise<ReaderIconPresetWriteResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.reader_icons.presets.upload_failed"),
    overrides: async (error) => {
      let invalidArgument: string | undefined;

      if (mentionsAnimatedImage(error)) {
        invalidArgument = t("admin.errors.image_animated");
      } else if (
        mentionsIconRejection(error) ||
        rpcErrorHasFieldViolation(error, "icon_crop")
      ) {
        invalidArgument = t(
          "admin.settings.reader_icons.presets.errors.rejected"
        );
      }

      return {
        "invalid-argument": invalidArgument,
        precondition: await uploadPreconditionMessage(error, locale),
      };
    },
    request: (options) =>
      apiClient.tenantSettings.uploadReaderIconPreset(
        {
          iconContentType: input.iconContentType,
          iconData: input.iconData,
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: () => ({}),
  });
};

export const deleteReaderIconPreset = async (
  input: { presetId: string; tenantId: string },
  locale: Locale
): Promise<ReaderIconPresetWriteResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.reader_icons.presets.delete_failed"),
    overrides: () => ({
      "not-found": t(
        "admin.settings.reader_icons.presets.errors.already_deleted"
      ),
    }),
    request: (options) =>
      apiClient.tenantSettings.deleteReaderIconPreset(
        { presetId: input.presetId, tenant: { tenantId: input.tenantId } },
        options
      ),
    toData: () => ({}),
  });
};
