import type { AdminTenantBrandMark } from "@publira/api-client/admin/types";
import { TenantBrandMarkKind } from "@publira/api-client/admin/types";
import type { RpcErrorMessageOverrides } from "@publira/api-client/error-messages";
import {
  RPC_ERROR_REASON,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";
import { cacheLife } from "next/cache";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import {
  mentionsAnimatedImage,
  mentionsStorageNotConfigured,
} from "./image-rejection";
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
import { toTenantBrandingImage } from "./tenant-branding-image";
import type { TenantBrandingImage } from "./tenant-branding-image";

/**
 * The third-party marks a tenant can upload, in the order the branding screen
 * lists them. Each is the lower snake case name the API files its image under.
 */
export const BRAND_MARK_KINDS = [
  "x_share",
  "line_share",
  "app_store_badge",
  "google_play_badge",
  "apple_sign_in",
  "google_sign_in",
] as const;

export type BrandMarkKind = (typeof BRAND_MARK_KINDS)[number];

const BRAND_MARK_KIND_TO_PROTO: Record<BrandMarkKind, TenantBrandMarkKind> = {
  app_store_badge: TenantBrandMarkKind.APP_STORE_BADGE,
  apple_sign_in: TenantBrandMarkKind.APPLE_SIGN_IN,
  google_play_badge: TenantBrandMarkKind.GOOGLE_PLAY_BADGE,
  google_sign_in: TenantBrandMarkKind.GOOGLE_SIGN_IN,
  line_share: TenantBrandMarkKind.LINE_SHARE,
  x_share: TenantBrandMarkKind.X_SHARE,
};

/** `undefined` for a kind this console does not know yet. */
const fromProtoKind = (kind: TenantBrandMarkKind): BrandMarkKind | undefined =>
  findEnumValue(BRAND_MARK_KIND_TO_PROTO, kind);

/** A mark the tenant has uploaded, with the consent it was uploaded under. */
export interface TenantBrandMark {
  kind: BrandMarkKind;
  image: TenantBrandingImage;
  /** The owner's guideline page the console showed when it was accepted. */
  termsUrl: string;
  termsAcceptedAt: string;
  /** Empty once the account that accepted has been deleted. */
  termsAcceptedByName: string;
}

export type TenantBrandMarks = Partial<Record<BrandMarkKind, TenantBrandMark>>;

export type TenantBrandMarksResult = SharedSettingsReadResult<{
  marks: TenantBrandMarks;
}>;

export type TenantBrandMarkResult = SettingsRequestResult<{
  mark: TenantBrandMark | null;
}>;

export interface UploadTenantBrandMarkInput {
  tenantId: string;
  kind: BrandMarkKind;
  imageContentType: string;
  imageData: Uint8Array;
  termsUrl: string;
}

/**
 * Tag the branding screen's read of the marks carries, so `updateTag` in a
 * Server Action shows an upload or a deletion in the same session.
 */
export const tenantBrandMarksCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "brand-marks");

/**
 * The generated `AdminTenantBrandMark` fields {@link toTenantBrandMark} reads.
 * The mark itself is the public `TenantBrandMark`, whose own fields are read
 * through the same message.
 */
type RawTenantBrandMark = Pick<
  AdminTenantBrandMark,
  "mark" | "termsAcceptedByUserName"
>;

/** `null` for an unknown kind, and for a mark whose image did not arrive. */
const toTenantBrandMark = (
  raw: RawTenantBrandMark | undefined
): TenantBrandMark | null => {
  const kind = raw?.mark ? fromProtoKind(raw.mark.kind) : undefined;

  const image = toTenantBrandingImage(
    raw?.mark?.imageUpdatedAt,
    raw?.mark?.imageVariants
  );

  if (!(kind && image)) {
    return null;
  }

  return {
    image,
    kind,
    termsAcceptedAt: raw?.mark?.termsAcceptedAt ?? "",
    termsAcceptedByName: raw?.termsAcceptedByUserName ?? "",
    termsUrl: raw?.mark?.termsUrl ?? "",
  };
};

/**
 * The rejections an upload can meet are worded here rather than taken from the
 * server, which answers in English. The `image_data` field violation is what
 * separates a rejected image from a bad kind or terms URL, which the console
 * never sends.
 */
const brandMarkOverrides = async (
  cause: unknown,
  locale: Locale
): Promise<RpcErrorMessageOverrides> => {
  const t = await getMessagesFor(locale);

  let precondition: string | undefined;

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.brandMarkTermsNotAccepted)) {
    precondition = t("admin.settings.brand_marks.validation.terms_required");
  } else if (mentionsStorageNotConfigured(cause)) {
    precondition = t("admin.errors.storage_not_configured");
  }

  let invalidArgument: string | undefined;

  if (mentionsAnimatedImage(cause)) {
    invalidArgument = t("admin.errors.image_animated");
  } else if (rpcErrorHasFieldViolation(cause, "image_data")) {
    invalidArgument = t("admin.settings.brand_marks.errors.rejected");
  }

  return {
    "invalid-argument": invalidArgument,
    precondition,
  };
};

const getTenantBrandMarksForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<TenantBrandMarksResult>> => {
  "use cache";
  // A mark names the account that accepted its terms, and an account is
  // renamed on the storefront, which clears no tag of the console's.
  cacheLife("minutes");

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.brand_marks.load_failed"),
    request: (options) =>
      apiClient.brandMarks.listTenantBrandMarks(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantBrandMarksCacheTag(tenantId)],
    toData: (response) => {
      const marks: TenantBrandMarks = {};

      for (const raw of response.brandMarks ?? []) {
        const mark = toTenantBrandMark(raw);

        if (mark) {
          marks[mark.kind] = mark;
        }
      }

      return { marks };
    },
  });
};

/** Every mark the tenant has uploaded, keyed by its kind. */
export const getTenantBrandMarks = (): Promise<TenantBrandMarksResult> =>
  settleSharedSettingsRead(getTenantBrandMarksForTenant);

/**
 * Stores the image as the tenant's mark of its kind, recording `termsUrl` as
 * the guidelines the administrator accepted. Only the Action that has checked
 * that acceptance calls it, so it always sends `termsAccepted`.
 */
export const uploadTenantBrandMark = async (
  input: UploadTenantBrandMarkInput,
  locale: Locale
): Promise<TenantBrandMarkResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.brand_marks.upload_failed"),
    overrides: (error) => brandMarkOverrides(error, locale),
    request: (options) =>
      apiClient.brandMarks.uploadTenantBrandMark(
        {
          imageContentType: input.imageContentType,
          imageData: input.imageData,
          kind: BRAND_MARK_KIND_TO_PROTO[input.kind],
          tenant: { tenantId: input.tenantId },
          termsAccepted: true,
          termsUrl: input.termsUrl,
        },
        options
      ),
    toData: (response) => ({ mark: toTenantBrandMark(response.brandMark) }),
  });
};

/** Deletes the tenant's mark of a kind together with its consent record. */
export const deleteTenantBrandMark = async (
  tenantId: string,
  kind: BrandMarkKind,
  locale: Locale
): Promise<TenantBrandMarkResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.brand_marks.delete_failed"),
    overrides: (error) => brandMarkOverrides(error, locale),
    request: (options) =>
      apiClient.brandMarks.deleteTenantBrandMark(
        {
          kind: BRAND_MARK_KIND_TO_PROTO[kind],
          tenant: { tenantId },
        },
        options
      ),
    toData: () => ({ mark: null }),
  });
};
