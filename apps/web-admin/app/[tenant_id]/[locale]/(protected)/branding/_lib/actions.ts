"use server";

import type { Locale } from "@publira/i18n";
import { toFieldErrors, toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import {
  findThemeTextContrastIssues,
  THEME_TEXT_CONTRAST_MIN_RATIO,
} from "@publira/utils/theme-contrast";
import { tenantThemeFontFamilySchema } from "@publira/utils/theme-css-variables";
import type { TenantThemeColors } from "@publira/utils/theme-css-variables";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionLocale } from "#lib/action-messages";
import { tenantIdFormSchema } from "#lib/auth-input";
import { withAdminSessionReauth } from "#lib/auth-session";
import {
  BRAND_MARK_KINDS,
  deleteTenantBrandMark,
  tenantBrandMarksCacheTag,
  uploadTenantBrandMark,
} from "#lib/brand-marks";
import { assertSameOrigin } from "#lib/csrf";
import { requiredTrimmedString } from "#lib/form-schemas";
import { imageUploadFileSchema } from "#lib/image-upload";
import type { AdminMessageAccessor } from "#lib/messages";
import { getMessagesFor } from "#lib/messages";
import { tenantSiteCacheTag } from "#lib/public-api";
import {
  deleteTenantDarkThemeSettings,
  deleteTenantIcon,
  deleteTenantLogo,
  deleteTenantSignInImage,
  tenantThemeCacheTag,
  updateTenantDarkThemeSettings,
  updateTenantThemeSettings,
  uploadTenantIcon,
  uploadTenantLogo,
  uploadTenantSignInImage,
} from "#lib/theme-settings";

import type {
  DarkThemeSettingsActionState,
  TenantBrandMarkActionState,
  TenantIconActionState,
  TenantLogoActionState,
  TenantSignInImageActionState,
  ThemeSettingsActionState,
  ThemeSettingsFieldErrors,
} from "../branding-types";
import { BRAND_MARK_GUIDELINE_URLS } from "./brand-mark-guidelines";

const hexColorCodeSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);
  const invalid = t("admin.settings.theme.validation.hex_color");

  return z
    .string({ error: invalid })
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/u, invalid)
    .transform((value) => value.toLowerCase());
};

const tenantThemeColorsSchema = async (locale: Locale) => {
  const [hexColorCode, tenantId] = await Promise.all([
    hexColorCodeSchema(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    tenantId,
    accentColor: hexColorCode,
    accentForegroundColor: hexColorCode,
    backgroundColor: hexColorCode,
    borderColor: hexColorCode,
    cardColor: hexColorCode,
    cardForegroundColor: hexColorCode,
    destructiveColor: hexColorCode,
    destructiveForegroundColor: hexColorCode,
    foregroundColor: hexColorCode,
    infoColor: hexColorCode,
    infoForegroundColor: hexColorCode,
    inputColor: hexColorCode,
    mutedColor: hexColorCode,
    mutedForegroundColor: hexColorCode,
    popoverColor: hexColorCode,
    popoverForegroundColor: hexColorCode,
    primaryColor: hexColorCode,
    primaryForegroundColor: hexColorCode,
    ringColor: hexColorCode,
    secondaryColor: hexColorCode,
    secondaryForegroundColor: hexColorCode,
    successColor: hexColorCode,
    successForegroundColor: hexColorCode,
    surfaceColor: hexColorCode,
    surfaceForegroundColor: hexColorCode,
    warningColor: hexColorCode,
    warningForegroundColor: hexColorCode,
  });
};

const tenantThemeSchema = async (locale: Locale) => {
  const [t, colors] = await Promise.all([
    getMessagesFor(locale),
    tenantThemeColorsSchema(locale),
  ]);

  return colors.extend({
    sansFontFamily: tenantThemeFontFamilySchema(
      t("admin.settings.theme.validation.font_family")
    ),
    serifFontFamily: tenantThemeFontFamilySchema(
      t("admin.settings.theme.validation.font_family")
    ),
  });
};

/** The label of each color's field on the form, by which a contrast error names it. */
const themeColorLabels = (t: AdminMessageAccessor) =>
  ({
    accentColor: t("admin.settings.theme.colors.accent.label"),
    accentForegroundColor: t(
      "admin.settings.theme.colors.accent_foreground.label"
    ),
    backgroundColor: t("admin.settings.theme.colors.background.label"),
    borderColor: t("admin.settings.theme.colors.border.label"),
    cardColor: t("admin.settings.theme.colors.card.label"),
    cardForegroundColor: t("admin.settings.theme.colors.card_foreground.label"),
    destructiveColor: t("admin.settings.theme.colors.destructive.label"),
    destructiveForegroundColor: t(
      "admin.settings.theme.colors.destructive_foreground.label"
    ),
    foregroundColor: t("admin.settings.theme.colors.foreground.label"),
    infoColor: t("admin.settings.theme.colors.info.label"),
    infoForegroundColor: t("admin.settings.theme.colors.info_foreground.label"),
    inputColor: t("admin.settings.theme.colors.input.label"),
    mutedColor: t("admin.settings.theme.colors.muted.label"),
    mutedForegroundColor: t(
      "admin.settings.theme.colors.muted_foreground.label"
    ),
    popoverColor: t("admin.settings.theme.colors.popover.label"),
    popoverForegroundColor: t(
      "admin.settings.theme.colors.popover_foreground.label"
    ),
    primaryColor: t("admin.settings.theme.colors.primary.label"),
    primaryForegroundColor: t(
      "admin.settings.theme.colors.primary_foreground.label"
    ),
    ringColor: t("admin.settings.theme.colors.ring.label"),
    secondaryColor: t("admin.settings.theme.colors.secondary.label"),
    secondaryForegroundColor: t(
      "admin.settings.theme.colors.secondary_foreground.label"
    ),
    successColor: t("admin.settings.theme.colors.success.label"),
    successForegroundColor: t(
      "admin.settings.theme.colors.success_foreground.label"
    ),
    surfaceColor: t("admin.settings.theme.colors.surface.label"),
    surfaceForegroundColor: t(
      "admin.settings.theme.colors.surface_foreground.label"
    ),
    warningColor: t("admin.settings.theme.colors.warning.label"),
    warningForegroundColor: t(
      "admin.settings.theme.colors.warning_foreground.label"
    ),
  }) satisfies Record<keyof TenantThemeColors, string>;

/** Upload and delete share one Action, told apart by `intent`. */
const tenantIconSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    imageUploadFileSchema(locale),
  ]);

  return z.discriminatedUnion("intent", [
    z.object({
      icon: imageFile,
      intent: z.literal("upload"),
      tenantId: requiredTrimmedString(t("admin.settings.tenant_missing")),
    }),
    z.object({
      intent: z.literal("delete"),
      tenantId: requiredTrimmedString(t("admin.settings.tenant_missing")),
    }),
  ]);
};

/** Upload and delete share one Action, told apart by `intent`. */
const tenantLogoSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    imageUploadFileSchema(locale),
  ]);

  return z.discriminatedUnion("intent", [
    z.object({
      intent: z.literal("upload"),
      logo: imageFile,
      tenantId: requiredTrimmedString(t("admin.settings.tenant_missing")),
    }),
    z.object({
      intent: z.literal("delete"),
      tenantId: requiredTrimmedString(t("admin.settings.tenant_missing")),
    }),
  ]);
};

/** Upload and delete share one Action, told apart by `intent`. */
const tenantSignInImageSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    imageUploadFileSchema(locale),
  ]);

  return z.discriminatedUnion("intent", [
    z.object({
      image: imageFile,
      intent: z.literal("upload"),
      tenantId: requiredTrimmedString(t("admin.settings.tenant_missing")),
    }),
    z.object({
      intent: z.literal("delete"),
      tenantId: requiredTrimmedString(t("admin.settings.tenant_missing")),
    }),
  ]);
};

/**
 * Upload and delete share one Action, told apart by `intent`. An upload carries
 * the box the administrator ticked beside the guidelines; the API refuses one
 * without the acceptance, and the check here keeps the file from being read and
 * sent first.
 */
const tenantBrandMarkSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    imageUploadFileSchema(locale),
  ]);

  const kind = z.enum(BRAND_MARK_KINDS, {
    error: t("admin.settings.brand_marks.kind_invalid"),
  });

  const tenantId = requiredTrimmedString(t("admin.settings.tenant_missing"));

  return z.discriminatedUnion("intent", [
    z.object({
      kind,
      tenantId,
      image: imageFile,
      intent: z.literal("upload"),
      termsAccepted: z.literal("true", {
        error: t("admin.settings.brand_marks.terms_required"),
      }),
    }),
    z.object({
      intent: z.literal("delete"),
      kind,
      tenantId,
    }),
  ]);
};

const tenantIdFormFields = {
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

const tenantThemeColorsFormFields = {
  ...tenantIdFormFields,
  accentColor: { kind: "value", name: "accent_color" },
  accentForegroundColor: { kind: "value", name: "accent_foreground_color" },
  backgroundColor: { kind: "value", name: "background_color" },
  borderColor: { kind: "value", name: "border_color" },
  cardColor: { kind: "value", name: "card_color" },
  cardForegroundColor: { kind: "value", name: "card_foreground_color" },
  destructiveColor: { kind: "value", name: "destructive_color" },
  destructiveForegroundColor: {
    kind: "value",
    name: "destructive_foreground_color",
  },
  foregroundColor: { kind: "value", name: "foreground_color" },
  infoColor: { kind: "value", name: "info_color" },
  infoForegroundColor: { kind: "value", name: "info_foreground_color" },
  inputColor: { kind: "value", name: "input_color" },
  mutedColor: { kind: "value", name: "muted_color" },
  mutedForegroundColor: { kind: "value", name: "muted_foreground_color" },
  popoverColor: { kind: "value", name: "popover_color" },
  popoverForegroundColor: { kind: "value", name: "popover_foreground_color" },
  primaryColor: { kind: "value", name: "primary_color" },
  primaryForegroundColor: { kind: "value", name: "primary_foreground_color" },
  ringColor: { kind: "value", name: "ring_color" },
  secondaryColor: { kind: "value", name: "secondary_color" },
  secondaryForegroundColor: {
    kind: "value",
    name: "secondary_foreground_color",
  },
  successColor: { kind: "value", name: "success_color" },
  successForegroundColor: { kind: "value", name: "success_foreground_color" },
  surfaceColor: { kind: "value", name: "surface_color" },
  surfaceForegroundColor: { kind: "value", name: "surface_foreground_color" },
  warningColor: { kind: "value", name: "warning_color" },
  warningForegroundColor: { kind: "value", name: "warning_foreground_color" },
} as const;

const tenantThemeFormFields = {
  ...tenantThemeColorsFormFields,
  sansFontFamily: { kind: "value", name: "sans_font_family" },
  serifFontFamily: { kind: "value", name: "serif_font_family" },
} as const;

const tenantIdInputSchema = async (locale: Locale) =>
  z.object({ tenantId: await tenantIdFormSchema(locale) });

const mapThemeContrastFieldErrors = async (
  issues: ReturnType<typeof findThemeTextContrastIssues>,
  locale: Locale
): Promise<ThemeSettingsFieldErrors> => {
  const t = await getMessagesFor(locale);
  const colorLabels = themeColorLabels(t);

  const fieldErrors: ThemeSettingsFieldErrors = {};

  // A color can fail more than one pair, such as a primary color that is
  // unreadable both under its own text and as a link on the page. Its field
  // shows the first, in the order the server looks for one.
  for (const issue of issues) {
    const message = t("admin.settings.theme.validation.contrast", {
      actual: issue.ratio,
      background: colorLabels[issue.background],
      foreground: colorLabels[issue.foreground],
      minimum: THEME_TEXT_CONTRAST_MIN_RATIO,
    });

    fieldErrors[issue.background] ??= message;
    fieldErrors[issue.foreground] ??= message;
  }

  return fieldErrors;
};

export const updateTenantThemeSettingsAction = async (
  _prevState: ThemeSettingsActionState,
  formData: FormData
): Promise<ThemeSettingsActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantThemeSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, tenantThemeFormFields)
  );

  if (!parsed.success) {
    const fieldErrors = toFieldErrors(parsed.error);

    if (fieldErrors.tenantId) {
      return {
        message: fieldErrors.tenantId,
        ok: false,
      };
    }

    return {
      fieldErrors,
      message: t("errors.validation"),
      ok: false,
    };
  }

  const { tenantId } = parsed.data;

  const contrastIssues = findThemeTextContrastIssues(parsed.data);

  if (contrastIssues.length > 0) {
    return {
      fieldErrors: await mapThemeContrastFieldErrors(contrastIssues, locale),
      message: t("admin.settings.theme.validation.contrast_summary"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    updateTenantThemeSettings(parsed.data, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // Refresh SSR theme injection for this admin app (public GetTenant cache).
  updateTag(tenantSiteCacheTag(tenantId));
  updateTag(tenantThemeCacheTag(tenantId));

  return {
    message: t("admin.settings.theme.saved"),
    ok: true,
    theme: result.theme,
  };
};

export const updateTenantDarkThemeAction = async (
  _prevState: DarkThemeSettingsActionState,
  formData: FormData
): Promise<DarkThemeSettingsActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantThemeColorsSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, tenantThemeColorsFormFields)
  );

  if (!parsed.success) {
    const fieldErrors = toFieldErrors(parsed.error);

    if (fieldErrors.tenantId) {
      return {
        message: fieldErrors.tenantId,
        ok: false,
      };
    }

    return {
      fieldErrors,
      message: t("errors.validation"),
      ok: false,
    };
  }

  const { tenantId } = parsed.data;

  const contrastIssues = findThemeTextContrastIssues(parsed.data);

  if (contrastIssues.length > 0) {
    return {
      fieldErrors: await mapThemeContrastFieldErrors(contrastIssues, locale),
      message: t("admin.settings.theme.validation.contrast_summary"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    updateTenantDarkThemeSettings(parsed.data, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The public GetTenant carries the dark palette beside the light one.
  updateTag(tenantSiteCacheTag(tenantId));
  updateTag(tenantThemeCacheTag(tenantId));

  return {
    darkTheme: result.darkTheme,
    message: t("admin.settings.theme.dark.saved"),
    ok: true,
  };
};

export const deleteTenantDarkThemeAction = async (
  _prevState: DarkThemeSettingsActionState,
  formData: FormData
): Promise<DarkThemeSettingsActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantIdInputSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, tenantIdFormFields)
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    deleteTenantDarkThemeSettings(tenantId, locale)
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  updateTag(tenantSiteCacheTag(tenantId));
  updateTag(tenantThemeCacheTag(tenantId));

  return {
    darkTheme: null,
    message: t("admin.settings.theme.dark.deleted"),
    ok: true,
  };
};

export const updateTenantIconAction = async (
  _prevState: TenantIconActionState,
  formData: FormData
): Promise<TenantIconActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantIconSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      icon: { kind: "file", name: "icon" },
      intent: { kind: "value", name: "intent" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    // One control, so the field message is the form message.
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const input = parsed.data;
  const isDelete = input.intent === "delete";

  // The file is read into memory inside the callback, so an unauthorized caller
  // never gets a 10MB upload buffered on its behalf.
  const result = await withAdminSessionReauth(async () => {
    if (input.intent === "delete") {
      return deleteTenantIcon(input.tenantId, locale);
    }

    return uploadTenantIcon(
      {
        iconContentType: input.icon.type,
        iconData: new Uint8Array(await input.icon.arrayBuffer()),
        tenantId: input.tenantId,
      },
      locale
    );
  });

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // Refresh the public site's tenant read and this screen's own private cache.
  updateTag(tenantSiteCacheTag(input.tenantId));
  updateTag(tenantThemeCacheTag(input.tenantId));

  return {
    message: isDelete
      ? t("admin.settings.icon.deleted")
      : t("admin.settings.icon.saved"),
    ok: true,
  };
};

export const updateTenantLogoAction = async (
  _prevState: TenantLogoActionState,
  formData: FormData
): Promise<TenantLogoActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantLogoSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      intent: { kind: "value", name: "intent" },
      logo: { kind: "file", name: "logo" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    // One control, so the field message is the form message.
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const input = parsed.data;
  const isDelete = input.intent === "delete";

  // The file is read into memory inside the callback, so an unauthorized caller
  // never gets a 10MB upload buffered on its behalf.
  const result = await withAdminSessionReauth(async () => {
    if (input.intent === "delete") {
      return deleteTenantLogo(input.tenantId, locale);
    }

    return uploadTenantLogo(
      {
        logoContentType: input.logo.type,
        logoData: new Uint8Array(await input.logo.arrayBuffer()),
        tenantId: input.tenantId,
      },
      locale
    );
  });

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // Refresh the public site's tenant read and this screen's own private cache.
  updateTag(tenantSiteCacheTag(input.tenantId));
  updateTag(tenantThemeCacheTag(input.tenantId));

  return {
    message: isDelete
      ? t("admin.settings.logo.deleted")
      : t("admin.settings.logo.saved"),
    ok: true,
  };
};

export const updateTenantSignInImageAction = async (
  _prevState: TenantSignInImageActionState,
  formData: FormData
): Promise<TenantSignInImageActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantSignInImageSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      image: { kind: "file", name: "sign_in_image" },
      intent: { kind: "value", name: "intent" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    // One control, so the field message is the form message.
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const input = parsed.data;
  const isDelete = input.intent === "delete";

  // The file is read into memory inside the callback, so an unauthorized caller
  // never gets a 10MB upload buffered on its behalf.
  const result = await withAdminSessionReauth(async () => {
    if (input.intent === "delete") {
      return deleteTenantSignInImage(input.tenantId, locale);
    }

    return uploadTenantSignInImage(
      {
        imageContentType: input.image.type,
        imageData: new Uint8Array(await input.image.arrayBuffer()),
        tenantId: input.tenantId,
      },
      locale
    );
  });

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // Refresh the public site's tenant read and this screen's own private cache.
  updateTag(tenantSiteCacheTag(input.tenantId));
  updateTag(tenantThemeCacheTag(input.tenantId));

  return {
    message: isDelete
      ? t("admin.settings.sign_in_image.deleted")
      : t("admin.settings.sign_in_image.saved"),
    ok: true,
  };
};

export const updateTenantBrandMarkAction = async (
  _prevState: TenantBrandMarkActionState,
  formData: FormData
): Promise<TenantBrandMarkActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantBrandMarkSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      image: { kind: "file", name: "image" },
      intent: { kind: "value", name: "intent" },
      kind: { kind: "value", name: "kind" },
      tenantId: { kind: "value", name: "tenant_id" },
      termsAccepted: { kind: "value", name: "terms_accepted" },
    })
  );

  if (!parsed.success) {
    // The fields sit in a dialog that has closed by the time this answers, so
    // the message is the form's.
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const input = parsed.data;
  const isDelete = input.intent === "delete";

  // The file is read into memory inside the callback, so an unauthorized caller
  // never gets a 10MB upload buffered on its behalf.
  const result = await withAdminSessionReauth(async () => {
    if (input.intent === "delete") {
      return deleteTenantBrandMark(input.tenantId, input.kind, locale);
    }

    return uploadTenantBrandMark(
      {
        imageContentType: input.image.type,
        imageData: new Uint8Array(await input.image.arrayBuffer()),
        kind: input.kind,
        tenantId: input.tenantId,
        // The page the dialog showed for this kind, so the record never names
        // a page the administrator was not shown.
        termsUrl: BRAND_MARK_GUIDELINE_URLS[input.kind],
      },
      locale
    );
  });

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  // The public site's tenant read carries the marks, and this screen reads
  // them through its own private cache.
  updateTag(tenantSiteCacheTag(input.tenantId));
  updateTag(tenantBrandMarksCacheTag(input.tenantId));

  return {
    message: isDelete
      ? t("admin.settings.brand_marks.deleted")
      : t("admin.settings.brand_marks.saved"),
    ok: true,
  };
};
