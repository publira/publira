import type {
  TenantTheme as RpcTenantTheme,
  TenantThemePalette,
} from "@publira/api-client/admin/types";
import {
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import {
  DEFAULT_TENANT_THEME_COLORS,
  resolveTenantThemeColors,
} from "@publira/utils/theme-css-variables";
import type {
  TenantTheme,
  TenantThemeColors,
} from "@publira/utils/theme-css-variables";
import { cacheTag } from "next/cache";

import { apiClient, withSessionHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { getMessagesFor } from "./messages";
import type { AdminMessageAccessor } from "./messages";
import { getAccessToken } from "./session";
import type { SettingsRefusalCopy } from "./settings-error";
import { settingsFailureMessage } from "./settings-error";
import { toTenantBrandingImage } from "./tenant-branding-image";
import type {
  TenantBrandingImage,
  TenantBrandingImageKind,
  TenantBrandingImages,
} from "./tenant-branding-image";

export interface UpdateTenantThemeSettingsInput extends TenantTheme {
  tenantId: string;
}

export type TenantThemeSettingsResult =
  | {
      ok: true;
      theme: TenantTheme;
      images: TenantBrandingImages;
    }
  | {
      ok: false;
      message: string;
      /**
       * The API rejected the session while reading the theme — the page raises
       * the login redirect. The save path throws instead, so only
       * {@link getTenantThemeSettings} ever sets it.
       */
      requiresSignIn?: boolean;
    };

export interface UpdateTenantDarkThemeSettingsInput extends TenantThemeColors {
  tenantId: string;
}

export type TenantDarkThemeSettingsResult =
  | {
      ok: true;
      /** `null` while the tenant has saved no dark palette. */
      darkTheme: TenantThemeColors | null;
    }
  | {
      ok: false;
      message: string;
      /** As {@link TenantThemeSettingsResult}'s: only the read sets it. */
      requiresSignIn?: boolean;
    };

export type TenantBrandingImageResult =
  | { ok: true; image: TenantBrandingImage | null }
  | { ok: false; message: string };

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
    message: t("admin.settings.theme.validation.palette_required"),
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
        rejected: t("admin.settings.icon.rejected"),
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
        rejected: t("admin.settings.logo.rejected"),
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
        rejected: t("admin.settings.sign_in_image.rejected"),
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
): Promise<CachedRead<TenantThemeSettingsResult>> => {
  "use cache: private";

  cacheTag(tenantThemeCacheTag(tenantId));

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

  try {
    const response = await apiClient.theme.getTenantTheme(
      {
        tenant: { tenantId: normalizedTenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      images: toTenantBrandingImages(response.theme),
      ok: true,
      theme: toTenantTheme(response.theme),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.theme.load_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const getTenantThemeSettings = async (
  tenantId: string,
  locale: Locale
): Promise<TenantThemeSettingsResult> =>
  settleCachedRead(
    await getTenantThemeSettingsForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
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
  try {
    const result = await getTenantThemeSettings(tenantId, locale);

    return result.ok ? result.images.logo : null;
  } catch {
    return null;
  }
};

export const updateTenantThemeSettings = async (
  input: UpdateTenantThemeSettingsInput,
  locale: Locale
): Promise<TenantThemeSettingsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = input.tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.theme.upsertTenantTheme(
      {
        tenant: { tenantId: normalizedTenantId },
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
      withSessionHeaders(sessionId)
    );

    return {
      images: toTenantBrandingImages(response.theme),
      ok: true,
      theme: toTenantTheme(response.theme),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.theme.save_failed"),
        locale,
        lightThemeRefusals(t)
      ),
      ok: false,
    };
  }
};

const getTenantDarkThemeSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantDarkThemeSettingsResult>> => {
  "use cache: private";

  cacheTag(tenantThemeCacheTag(tenantId));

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

  try {
    const response = await apiClient.theme.getTenantDarkTheme(
      { tenant: { tenantId: normalizedTenantId } },
      withSessionHeaders(sessionId)
    );

    return { darkTheme: toTenantThemeColors(response.darkTheme), ok: true };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.theme.dark.load_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * A failure the API classifies is worded inside the dark palette's own card,
 * which leaves the light palette, the images, and the marks editable.
 */
export const getTenantDarkThemeSettings = async (
  tenantId: string,
  locale: Locale
): Promise<TenantDarkThemeSettingsResult> =>
  settleCachedRead(
    await getTenantDarkThemeSettingsForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
  );

export const updateTenantDarkThemeSettings = async (
  { tenantId, ...darkTheme }: UpdateTenantDarkThemeSettingsInput,
  locale: Locale
): Promise<TenantDarkThemeSettingsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.theme.upsertTenantDarkTheme(
      { darkTheme, tenant: { tenantId: normalizedTenantId } },
      withSessionHeaders(sessionId)
    );

    return { darkTheme: toTenantThemeColors(response.darkTheme), ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.theme.dark.save_failed"),
        locale,
        darkThemeRefusals(t)
      ),
      ok: false,
    };
  }
};

export const deleteTenantDarkThemeSettings = async (
  tenantId: string,
  locale: Locale
): Promise<TenantDarkThemeSettingsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.theme.deleteTenantDarkTheme(
      { tenant: { tenantId: normalizedTenantId } },
      withSessionHeaders(sessionId)
    );

    return { darkTheme: null, ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.theme.dark.delete_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const uploadTenantBrandingImage = async (
  input: UploadTenantBrandingImageInput,
  locale: Locale
): Promise<TenantBrandingImageResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = input.tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  const { copy, fromTheme, upload } = BRANDING_IMAGE_RPCS[input.kind];

  try {
    const response = await upload(
      { tenantId: normalizedTenantId },
      { contentType: input.imageContentType, data: input.imageData },
      withSessionHeaders(sessionId)
    );

    return { image: fromTheme(response.theme), ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        copy(t).uploadFailed,
        locale,
        brandingImageRefusals(input.kind, t)
      ),
      ok: false,
    };
  }
};

export const deleteTenantBrandingImage = async (
  tenantId: string,
  kind: TenantBrandingImageKind,
  locale: Locale
): Promise<TenantBrandingImageResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  const { copy, fromTheme, remove } = BRANDING_IMAGE_RPCS[kind];

  try {
    const response = await remove(
      { tenantId: normalizedTenantId },
      withSessionHeaders(sessionId)
    );

    return { image: fromTheme(response.theme), ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        copy(t).deleteFailed,
        locale,
        brandingImageRefusals(kind, t)
      ),
      ok: false,
    };
  }
};
