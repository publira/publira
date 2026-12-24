import type { Locale } from "@publira/i18n";
import type { z } from "zod";

import { NOTICE_PARAM_NAME } from "./login-notice";
import { RPC_NOTICES } from "./rpc-notice";
import type { SignInProvider } from "./sign-in-provider";
import { tenantLocalePath } from "./tenant-locale-path";

/** What went through, worded as done. */
const SETTINGS_SUCCESS_NOTICES = [
  "data_export_requested",
  "email_change_requested",
  "linked_account_linked",
  "linked_account_unlinked",
  "mfa_disabled",
  "notification_preferences_updated",
  "passkey_removed",
  "password_changed",
  "profile_updated",
] as const;

const isOneOf = <const Value extends string>(values: readonly Value[]) => {
  const set: ReadonlySet<string> = new Set(values);

  return (value: string): value is Value => set.has(value);
};

/** The profile, the account deletion, and the copy of the reader's data. */
export const ACCOUNT_NOTICES = [
  "birth_date_invalid",
  "data_export_gone",
  "data_export_in_progress",
  "data_export_request_failed",
  "data_export_requested",
  "data_export_storage_unavailable",
  "delete_failed",
  "delete_last_tenant_admin",
  "name_required",
  "name_too_long",
  "profile_update_failed",
  "profile_updated",
] as const;

export const isAccountNotice = isOneOf(ACCOUNT_NOTICES);

/** The notification preferences. */
export const NOTIFICATION_NOTICES = [
  "notification_preferences_invalid",
  "notification_preferences_update_failed",
  "notification_preferences_updated",
] as const;

export const isNotificationNotice = isOneOf(NOTIFICATION_NOTICES);

/** The email address, the password, and a password that confirms a change. */
export const CREDENTIAL_NOTICES = [
  "confirm_wrong_password",
  "email_change_failed",
  "email_change_requested",
  "email_disposable_domain",
  "email_invalid",
  "email_refused",
  "email_required",
  "password_change_failed",
  "password_changed",
  "password_mismatch",
  "password_required",
  "password_too_long",
  "password_too_short",
  "password_unchanged",
] as const;

export const isCredentialNotice = isOneOf(CREDENTIAL_NOTICES);

/** The accounts of a sign-in provider linked to the reader's. */
export const LINKED_ACCOUNT_NOTICES = [
  "linked_account_last",
  "linked_account_link_already_linked",
  "linked_account_link_another_account",
  "linked_account_link_failed",
  "linked_account_link_unverified",
  "linked_account_linked",
  "linked_account_unlink_failed",
  "linked_account_unlinked",
  "social_unavailable",
] as const;

export const isLinkedAccountNotice = isOneOf(LINKED_ACCOUNT_NOTICES);

/**
 * The linked-account notices whose wording names the provider they are about,
 * which a redirect without `provider` leaves nothing to say for.
 */
export const isProviderNotice = isOneOf([
  "linked_account_link_already_linked",
  "linked_account_link_another_account",
  "linked_account_link_unverified",
  "linked_account_linked",
] as const);

/** Two-step verification, the passkeys, and the sign-in that confirms them. */
export const FACTOR_NOTICES = [
  "confirm_unconfirmed",
  "mfa_disable_failed",
  "mfa_disable_in_console",
  "mfa_disable_unconfirmed",
  "mfa_disabled",
  "mfa_invalid_code",
  "mfa_locked",
  "passkey_add_failed",
  "passkey_last",
  "passkey_limit",
  "passkey_not_found",
  "passkey_remove_failed",
  "passkey_removed",
] as const;

export const isFactorNotice = isOneOf(FACTOR_NOTICES);

/** What a redirect to a settings screen can say happened. */
export const SETTINGS_NOTICES = [
  ...ACCOUNT_NOTICES,
  ...NOTIFICATION_NOTICES,
  ...CREDENTIAL_NOTICES,
  ...LINKED_ACCOUNT_NOTICES,
  ...FACTOR_NOTICES,
  "invalid",
  ...RPC_NOTICES,
] as const;

export type SettingsNotice = (typeof SETTINGS_NOTICES)[number];

export const isSettingsNotice = isOneOf(SETTINGS_NOTICES);

const isSuccessNotice = isOneOf(SETTINGS_SUCCESS_NOTICES);

export const settingsNoticeTone = (
  notice: SettingsNotice
): "error" | "success" => (isSuccessNotice(notice) ? "success" : "error");

/**
 * The query parameter naming the provider a linked-account notice is about.
 * It takes one of {@link SignInProvider}, so it names a proper noun the
 * screen already knows rather than carrying one.
 */
export const NOTICE_PROVIDER_PARAM_NAME = "provider";

/** The query a redirect to a settings screen carries. */
export const settingsNoticeQuery = (
  notice: SettingsNotice,
  provider?: SignInProvider
): URLSearchParams => {
  const params = new URLSearchParams({ [NOTICE_PARAM_NAME]: notice });

  if (provider) {
    params.set(NOTICE_PROVIDER_PARAM_NAME, provider);
  }

  return params;
};

/** The settings screens a notice is shown on. */
export type SettingsScreen =
  | "/settings"
  | "/settings/notifications"
  | "/settings/security";

/**
 * A settings screen with a notice.
 *
 * The locale is a parameter because Actions cannot read `next/root-params`;
 * it comes from the form's hidden field. `tenantId` is `null` for a refused form
 * that named no tenant ({@link tenantLocalePath}).
 */
export const settingsNoticePath = async (
  locale: Locale,
  tenantId: string | null,
  screen: SettingsScreen,
  notice: SettingsNotice,
  provider?: SignInProvider
): Promise<string> => {
  const path = await tenantLocalePath(tenantId, locale, screen);

  return `${path}?${settingsNoticeQuery(notice, provider).toString()}`;
};

/** The notice for one issue of the field a refused form named first. */
export type SettingsFieldNotices = Partial<
  Record<string, (issue: z.core.$ZodIssue) => SettingsNotice>
>;

/**
 * A password field: left empty, or longer than any the API takes, which no
 * reader types and is not worth a sentence of its own.
 */
export const passwordFieldNotice = (issue: z.core.$ZodIssue): SettingsNotice =>
  issue.code === "too_big" ? "invalid" : "password_required";

/** An address field: left empty, or not an address. */
export const emailFieldNotice = (issue: z.core.$ZodIssue): SettingsNotice =>
  issue.code === "invalid_format" ? "email_invalid" : "email_required";

/**
 * What a settings screen says about a form it refused before sending it: the
 * notice `byField` gives for the first issue whose field it names, and
 * `fallback` when it names none of them, such as a hidden field a reader
 * cannot correct.
 */
export const settingsFormNotice = (
  error: z.ZodError,
  byField: SettingsFieldNotices,
  fallback: SettingsNotice = "invalid"
): SettingsNotice => {
  for (const issue of error.issues) {
    const field = String(issue.path.at(0));

    const notice = Object.hasOwn(byField, field)
      ? byField[field]?.(issue)
      : undefined;

    if (notice) {
      return notice;
    }
  }

  return fallback;
};
