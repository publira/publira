import type * as ActionForm from "@publira/ui-components/action-form";
import type {
  TenantTheme,
  TenantThemeColors,
} from "@publira/utils/theme-css-variables";

export type ThemeSettingsFieldErrors = Partial<
  Record<
    | "primaryColor"
    | "secondaryColor"
    | "accentColor"
    | "backgroundColor"
    | "foregroundColor"
    | "surfaceColor"
    | "surfaceForegroundColor"
    | "serifFontFamily"
    | "cardColor"
    | "cardForegroundColor"
    | "popoverColor"
    | "popoverForegroundColor"
    | "primaryForegroundColor"
    | "secondaryForegroundColor"
    | "accentForegroundColor"
    | "mutedColor"
    | "mutedForegroundColor"
    | "borderColor"
    | "inputColor"
    | "ringColor"
    | "sansFontFamily"
    | "successColor"
    | "successForegroundColor"
    | "warningColor"
    | "warningForegroundColor"
    | "destructiveColor"
    | "destructiveForegroundColor"
    | "infoColor"
    | "infoForegroundColor",
    string
  >
>;

export type ThemeSettingsActionState =
  | (ActionForm.Result<ThemeSettingsFieldErrors> &
      ({ ok: true; theme: TenantTheme } | { ok: false }))
  | null;

/**
 * What a save or a delete of the dark palette answers. `darkTheme` is `null`
 * once the tenant has none, which is what a delete leaves.
 */
export type DarkThemeSettingsActionState =
  | (ActionForm.Result<ThemeSettingsFieldErrors> &
      ({ ok: true; darkTheme: TenantThemeColors | null } | { ok: false }))
  | null;
