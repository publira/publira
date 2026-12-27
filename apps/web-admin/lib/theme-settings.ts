import type {
  TenantTheme as RpcTenantTheme,
  TenantThemePalette,
} from "@publira/api-client/admin/types";
import {
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  DEFAULT_TENANT_THEME_COLORS,
  resolveTenantThemeColors,
} from "@publira/utils/theme-css-variables";
import type {
  TenantTheme,
  TenantThemeColors,
} from "@publira/utils/theme-css-variables";

import type { withSessionHeaders } from "./api-client";
import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import type { AdminMessageAccessor } from "./messages";
import type { SettingsRefusalCopy } from "./settings-error";
import { settingsRefusal } from "./settings-error";
import {
  attemptSettingsRead,
  readSettings,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";
import { toTenantBrandingImage } from "./tenant-branding-image";
import type {
  TenantBrandingImage,
  TenantBrandingImageKind,
  TenantBrandingImages,
} from "./tenant-branding-image";

export interface UpdateTenantThemeSettingsInput extends TenantTheme {
  tenantId: string;
}

export type GetTenantThemeSettingsResult = SettingsReadResult<{
  images: TenantBrandingImages;
  theme: TenantTheme;
}>;

export type UpdateTenantThemeSettingsResult = SettingsRequestResult<{
  images: TenantBrandingImages;
  theme: TenantTheme;
}>;

export interface UpdateTenantDarkThemeSettingsInput extends TenantThemeColors {
  tenantId: string;
}

interface TenantDarkThemeSettings {
  /** `null` while the tenant has saved no dark palette. */
  darkTheme: TenantThemeColors | null;
}

export type GetTenantDarkThemeSettingsResult =
  SettingsReadResult<TenantDarkThemeSettings>;

export type UpdateTenantDarkThemeSettingsResult =
  SettingsRequestResult<TenantDarkThemeSettings>;

export type TenantBrandingImageResult = SettingsRequestResult<{
  image: TenantBrandingImage | null;
}>;

export interface UploadTenantBrandingImageInput {
  tenantId: string;
  kind: TenantBrandingImageKind;
  imageContentType: string;
  imageData: Uint8Array;
}

/**
 * Tag the branding screen's cached read carries, so `updateTag` in a Server
 * Action makes a saved theme or a replaced icon visible in the same session
 * instead of leaving the previous value in the private cache.
 */
export const tenantThemeCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "theme-settings");

const paletteRefusals = (
  prefix: "theme" | "dark_theme",
  t: AdminMessageAccessor
): SettingsRefusalCopy[] => [
  {
    field: prefix,
    message: t("admin.settings.theme.errors.palette_required"),
  },
  ...Object.keys(DEFAULT_TENANT_THEME_COLORS).flatMap(
    (color): SettingsRefusalCopy[] => {
      const field = `${prefix}.${color.replaceAll(
        /[A-Z]/gu,
        (letter) => `_${letter.toLowerCase()}`
      )}`;

      return [
        {
          field,
          fieldReason: RPC_FIELD_VIOLATION_REASON.themeColorContrast,
          message: t("admin.settings.theme.validation.contrast_summary"),
        },
        {
          field,
          fieldReason: RPC_FIELD_VIOLATION_REASON.themeHexColorInvalid,
          message: t("admin.settings.theme.validation.hex_color"),
        },
      ];
    }
  ),
];

const lightThemeRefusals = (t: AdminMessageAccessor) =>
  [
    ...paletteRefusals("theme", t),
    {
      field: "theme.serif_font_family",
      message: t("admin.settings.theme.validation.font_family"),
    },
    {
      field: "theme.sans_font_family",
      message: t("admin.settings.theme.validation.font_family"),
    },
  ] satisfies readonly SettingsRefusalCopy[];

const darkThemeRefusals = (t: AdminMessageAccessor) =>
  paletteRefusals("dark_theme", t);

/** The generated `TenantTheme` fields the theme's images are read from. */
type RawBrandingImages = Pick<
  RpcTenantTheme,
  | "iconImageUpdatedAt"
  | "iconImageVariants"
  | "logoImageUpdatedAt"
  | "logoImageVariants"
  | "signInImageUpdatedAt"
  | "signInImageVariants"
>;

type SessionCallOptions = ReturnType<typeof withSessionHeaders>;

interface BrandingImageRpcs {
  /** What the operator is told when a write of this image fails. */
  copy: (t: AdminMessageAccessor) => {
    deleteFailed: string;
    rejected: string;
    uploadFailed: string;
  };
  /** The upload's request field a refused image is reported on. */
  dataField: string;
  fromTheme: (
    theme: RawBrandingImages | undefined
  ) => TenantBrandingImage | null;
  remove: (
    tenant: { tenantId: string },
    options: SessionCallOptions
  ) => Promise<{ theme?: RawBrandingImages }>;
  upload: (
    tenant: { tenantId: string },
    image: { contentType: string; data: Uint8Array },
    options: SessionCallOptions
  ) => Promise<{ theme?: RawBrandingImages }>;
}

/**
 * What differs between the theme's images on the way to the API. Each has RPCs
 * of its own, and the theme they answer names each image's fields differently.
 */
const BRANDING_IMAGE_RPCS: Record<TenantBrandingImageKind, BrandingImageRpcs> =
  {
    icon: {
      copy: (t) => ({
        deleteFailed: t("admin.settings.icon.delete_failed"),
        rejected: t("admin.settings.icon.errors.rejected"),
        uploadFailed: t("admin.settings.icon.upload_failed"),
      }),
      dataField: "icon_data",
      fromTheme: (theme) =>
        toTenantBrandingImage(
          theme?.iconImageUpdatedAt,
          theme?.iconImageVariants
        ),
      remove: (tenant, options) =>
        apiClient.theme.deleteTenantIcon({ tenant }, options),
      upload: (tenant, image, options) =>
        apiClient.theme.uploadTenantIcon(
          { iconContentType: image.contentType, iconData: image.data, tenant },
          options
        ),
    },
    logo: {
      copy: (t) => ({
        deleteFailed: t("admin.settings.logo.delete_failed"),
        rejected: t("admin.settings.logo.errors.rejected"),
        uploadFailed: t("admin.settings.logo.upload_failed"),
      }),
      dataField: "logo_data",
      fromTheme: (theme) =>
        toTenantBrandingImage(
          theme?.logoImageUpdatedAt,
          theme?.logoImageVariants
        ),
      remove: (tenant, options) =>
        apiClient.theme.deleteTenantLogo({ tenant }, options),
      upload: (tenant, image, options) =>
        apiClient.theme.uploadTenantLogo(
          { logoContentType: image.contentType, logoData: image.data, tenant },
          options
        ),
    },
    sign_in_image: {
      copy: (t) => ({
        deleteFailed: t("admin.settings.sign_in_image.delete_failed"),
        rejected: t("admin.settings.sign_in_image.errors.rejected"),
        uploadFailed: t("admin.settings.sign_in_image.upload_failed"),
      }),
      dataField: "image_data",
      fromTheme: (theme) =>
        toTenantBrandingImage(
          theme?.signInImageUpdatedAt,
          theme?.signInImageVariants
        ),
      remove: (tenant, options) =>
        apiClient.theme.deleteTenantSignInImage({ tenant }, options),
      upload: (tenant, image, options) =>
        apiClient.theme.uploadTenantSignInImage(
          {
            imageContentType: image.contentType,
            imageData: image.data,
            tenant,
          },
          options
        ),
    },
  };

const brandingImageRefusals = (
  kind: TenantBrandingImageKind,
  t: AdminMessageAccessor
) =>
  [
    {
      field: BRANDING_IMAGE_RPCS[kind].dataField,
      message: BRANDING_IMAGE_RPCS[kind].copy(t).rejected,
    },
    {
      message: t("admin.errors.storage_not_configured"),
      reason: RPC_ERROR_REASON.storageNotConfigured,
    },
  ] satisfies readonly SettingsRefusalCopy[];

const toTenantBrandingImages = (
  theme: RawBrandingImages | undefined
): TenantBrandingImages => ({
  icon: BRANDING_IMAGE_RPCS.icon.fromTheme(theme),
  logo: BRANDING_IMAGE_RPCS.logo.fromTheme(theme),
  sign_in_image: BRANDING_IMAGE_RPCS.sign_in_image.fromTheme(theme),
});

const toTenantTheme = (
  theme?: Pick<RpcTenantTheme, keyof TenantTheme>
): TenantTheme => resolveTenantThemeColors(theme);

const toTenantThemeColors = (
  palette?: Pick<TenantThemePalette, keyof TenantThemeColors> | null
): TenantThemeColors | null => {
  if (!palette) {
    return null;
  }

  const theme = resolveTenantThemeColors(palette);
  const colors = { ...DEFAULT_TENANT_THEME_COLORS };

  // SAFETY: `DEFAULT_TENANT_THEME_COLORS` is a `TenantThemeColors`, so its
  // keys are that type's keys and no others.
  for (const key of Object.keys(
    DEFAULT_TENANT_THEME_COLORS
  ) as (keyof TenantThemeColors)[]) {
    colors[key] = theme[key];
  }

  return colors;
};

const getTenantThemeSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetTenantThemeSettingsResult>> => {
  "use cache: private";

  return await readSettings({
    locale,
    sessionId,
    failed: (t) => t("admin.settings.theme.load_failed"),
    request: (options) =>
      apiClient.theme.getTenantTheme(
        {
          tenant: { tenantId },
        },
        options
      ),
    tags: [tenantThemeCacheTag(tenantId)],
    toData: (response) => ({
      images: toTenantBrandingImages(response.theme),
      theme: toTenantTheme(response.theme),
    }),
  });
};

export const getTenantThemeSettings = (
  tenantId: string,
  locale: Locale
): Promise<GetTenantThemeSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantThemeSettingsForSession(tenantId, locale, sessionId)
  );

/**
 * Logo for the console chrome. An unset theme, a classified RPC failure, or
 * an unexpected throw all become `null` — the shell keeps the tenant-name
 * text instead of taking the layout down.
 */
export const getTenantThemeLogo = async (
  tenantId: string,
  locale: Locale
): Promise<TenantBrandingImage | null> => {
  const result = await attemptSettingsRead((sessionId) =>
    getTenantThemeSettingsForSession(tenantId, locale, sessionId)
  );

  return result.ok ? result.images.logo : null;
};

export const updateTenantThemeSettings = (
  input: UpdateTenantThemeSettingsInput,
  locale: Locale
): Promise<UpdateTenantThemeSettingsResult> =>
  requestSettings({
    locale,
    failed: (t) => t("admin.settings.theme.save_failed"),
    refused: (error, t) => settingsRefusal(error, lightThemeRefusals(t)),
    request: (options) =>
      apiClient.theme.upsertTenantTheme(
        {
          tenant: { tenantId: input.tenantId },
          theme: {
            accentColor: input.accentColor,
            accentForegroundColor: input.accentForegroundColor,
            backgroundColor: input.backgroundColor,
            borderColor: input.borderColor,
            cardColor: input.cardColor,
            cardForegroundColor: input.cardForegroundColor,
            destructiveColor: input.destructiveColor,
            destructiveForegroundColor: input.destructiveForegroundColor,
            foregroundColor: input.foregroundColor,
            infoColor: input.infoColor,
            infoForegroundColor: input.infoForegroundColor,
            inputColor: input.inputColor,
            mutedColor: input.mutedColor,
            mutedForegroundColor: input.mutedForegroundColor,
            popoverColor: input.popoverColor,
            popoverForegroundColor: input.popoverForegroundColor,
            primaryColor: input.primaryColor,
            primaryForegroundColor: input.primaryForegroundColor,
            ringColor: input.ringColor,
            sansFontFamily: input.sansFontFamily,
            secondaryColor: input.secondaryColor,
            secondaryForegroundColor: input.secondaryForegroundColor,
            serifFontFamily: input.serifFontFamily,
            successColor: input.successColor,
            successForegroundColor: input.successForegroundColor,
            surfaceColor: input.surfaceColor,
            surfaceForegroundColor: input.surfaceForegroundColor,
            warningColor: input.warningColor,
            warningForegroundColor: input.warningForegroundColor,
          },
        },
        options
      ),
    toData: (response) => ({
      images: toTenantBrandingImages(response.theme),
      theme: toTenantTheme(response.theme),
    }),
  });

const getTenantDarkThemeSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetTenantDarkThemeSettingsResult>> => {
  "use cache: private";

  return await readSettings({
    locale,
    sessionId,
    failed: (t) => t("admin.settings.theme.dark.load_failed"),
    request: (options) =>
      apiClient.theme.getTenantDarkTheme({ tenant: { tenantId } }, options),
    tags: [tenantThemeCacheTag(tenantId)],
    toData: (response) => ({
      darkTheme: toTenantThemeColors(response.darkTheme),
    }),
  });
};

/**
 * A failure the API classifies is worded inside the dark palette's own card,
 * which leaves the light palette, the images, and the marks editable.
 */
export const getTenantDarkThemeSettings = (
  tenantId: string,
  locale: Locale
): Promise<GetTenantDarkThemeSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantDarkThemeSettingsForSession(tenantId, locale, sessionId)
  );

export const updateTenantDarkThemeSettings = (
  { tenantId, ...darkTheme }: UpdateTenantDarkThemeSettingsInput,
  locale: Locale
): Promise<UpdateTenantDarkThemeSettingsResult> =>
  requestSettings({
    locale,
    failed: (t) => t("admin.settings.theme.dark.save_failed"),
    refused: (error, t) => settingsRefusal(error, darkThemeRefusals(t)),
    request: (options) =>
      apiClient.theme.upsertTenantDarkTheme(
        { darkTheme, tenant: { tenantId } },
        options
      ),
    toData: (response) => ({
      darkTheme: toTenantThemeColors(response.darkTheme),
    }),
  });

export const deleteTenantDarkThemeSettings = (
  tenantId: string,
  locale: Locale
): Promise<UpdateTenantDarkThemeSettingsResult> =>
  requestSettings({
    locale,
    failed: (t) => t("admin.settings.theme.dark.delete_failed"),
    request: (options) =>
      apiClient.theme.deleteTenantDarkTheme({ tenant: { tenantId } }, options),
    toData: () => ({ darkTheme: null }),
  });

export const uploadTenantBrandingImage = (
  input: UploadTenantBrandingImageInput,
  locale: Locale
): Promise<TenantBrandingImageResult> => {
  const { copy, fromTheme, upload } = BRANDING_IMAGE_RPCS[input.kind];

  return requestSettings({
    locale,
    failed: (t) => copy(t).uploadFailed,
    refused: (error, t) =>
      settingsRefusal(error, brandingImageRefusals(input.kind, t)),
    request: (options) =>
      upload(
        { tenantId: input.tenantId },
        { contentType: input.imageContentType, data: input.imageData },
        options
      ),
    toData: (response) => ({ image: fromTheme(response.theme) }),
  });
};

export const deleteTenantBrandingImage = (
  tenantId: string,
  kind: TenantBrandingImageKind,
  locale: Locale
): Promise<TenantBrandingImageResult> => {
  const { copy, fromTheme, remove } = BRANDING_IMAGE_RPCS[kind];

  return requestSettings({
    locale,
    failed: (t) => copy(t).deleteFailed,
    refused: (error, t) =>
      settingsRefusal(error, brandingImageRefusals(kind, t)),
    request: (options) => remove({ tenantId }, options),
    toData: (response) => ({ image: fromTheme(response.theme) }),
  });
};
