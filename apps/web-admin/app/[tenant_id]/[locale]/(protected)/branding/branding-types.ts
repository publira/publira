import type * as ActionForm from "@publira/ui-components/action-form";
import type {
  TenantTheme,
  TenantThemeColors,
} from "@publira/utils/theme-css-variables";

export type ThemeSettingsActionState =
  | (ActionForm.Result & ({ ok: true; theme: TenantTheme } | { ok: false }))
  | null;

/**
 * What a save or a delete of the dark palette answers. `darkTheme` is `null`
 * once the tenant has none, which is what a delete leaves.
 */
export type DarkThemeSettingsActionState =
  | (ActionForm.Result &
      ({ ok: true; darkTheme: TenantThemeColors | null } | { ok: false }))
  | null;
