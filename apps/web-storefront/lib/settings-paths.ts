/**
 * The settings screens an Action or a sign-in sends the reader back to.
 *
 * They are kept apart from `settings-notice.ts`, which reads the tenant, so
 * that a Client Component can post one as its form's `returnTo`.
 */
export const SETTINGS_RETURN_TO = "/settings";
export const NOTIFICATION_SETTINGS_RETURN_TO = "/settings/notifications";
export const SECURITY_SETTINGS_RETURN_TO = "/settings/security";

/** The settings screens a notice is shown on. */
export type SettingsScreen =
  | typeof NOTIFICATION_SETTINGS_RETURN_TO
  | typeof SECURITY_SETTINGS_RETURN_TO
  | typeof SETTINGS_RETURN_TO;
