import type { Locale } from "@publira/i18n";
import type { z } from "zod";

import { NOTICE_PARAM_NAME } from "./login-notice";
import type { StorefrontMessageAccessor } from "./messages";
import { RPC_NOTICES, rpcNoticeMessage } from "./rpc-notice";
import { SIGN_IN_PROVIDER_NAMES } from "./sign-in-provider";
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

/** A type guard for one of `values`. */
const isOneOf = <const Value extends string>(values: readonly Value[]) => {
  const set: ReadonlySet<string> = new Set(values);

  return (value: string): value is Value => set.has(value);
};

/** The profile, the account deletion, and the copy of the reader's data. */
const ACCOUNT_NOTICES = [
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

const isAccountNotice = isOneOf(ACCOUNT_NOTICES);

/** The notification preferences. */
const NOTIFICATION_NOTICES = [
  "notification_preferences_invalid",
  "notification_preferences_update_failed",
  "notification_preferences_updated",
] as const;

const isNotificationNotice = isOneOf(NOTIFICATION_NOTICES);

/** The email address and the password. */
const CREDENTIAL_NOTICES = [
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
  "password_unchanged",
] as const;

const isCredentialNotice = isOneOf(CREDENTIAL_NOTICES);

/** The accounts of a sign-in provider linked to the reader's. */
const LINKED_ACCOUNT_NOTICES = [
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

const isLinkedAccountNotice = isOneOf(LINKED_ACCOUNT_NOTICES);

/** Two-step verification, the passkeys, and the sign-in that confirms them. */
const FACTOR_NOTICES = [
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

const isFactorNotice = isOneOf(FACTOR_NOTICES);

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
 * it comes from the form's hidden field.
 */
export const settingsNoticePath = async (
  locale: Locale,
  tenantId: string,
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

/** The wording of an account notice. */
const accountNoticeMessage = (
  t: StorefrontMessageAccessor,
  notice: (typeof ACCOUNT_NOTICES)[number]
): string => {
  switch (notice) {
    case "birth_date_invalid": {
      return t("storefront.auth.fields.birth_date_invalid");
    }

    case "data_export_gone": {
      return t("storefront.settings.data_export_gone");
    }

    case "data_export_in_progress": {
      return t("storefront.settings.data_export_in_progress");
    }

    case "data_export_request_failed": {
      return t("storefront.settings.data_export_request_failed");
    }

    case "data_export_requested": {
      return t("storefront.settings.data_export_requested");
    }

    case "data_export_storage_unavailable": {
      return t("storefront.settings.data_export_storage_unavailable");
    }

    case "delete_failed": {
      return t("storefront.settings.delete_failed");
    }

    case "delete_last_tenant_admin": {
      return t("storefront.settings.delete_last_tenant_admin");
    }

    case "name_required": {
      return t("storefront.settings.name_required");
    }

    case "name_too_long": {
      return t("storefront.settings.name_too_long");
    }

    case "profile_update_failed": {
      return t("storefront.settings.profile_update_failed");
    }

    case "profile_updated": {
      return t("storefront.settings.profile_updated");
    }

    default: {
      return notice satisfies never;
    }
  }
};

/** The wording of a notification preferences notice. */
const notificationNoticeMessage = (
  t: StorefrontMessageAccessor,
  notice: (typeof NOTIFICATION_NOTICES)[number]
): string => {
  switch (notice) {
    case "notification_preferences_invalid": {
      return t("storefront.settings.notification_preferences_invalid");
    }

    case "notification_preferences_update_failed": {
      return t("storefront.settings.notification_preferences_update_failed");
    }

    case "notification_preferences_updated": {
      return t("storefront.settings.notification_preferences_updated");
    }

    default: {
      return notice satisfies never;
    }
  }
};

/** The wording of an email address or password notice. */
const credentialNoticeMessage = (
  t: StorefrontMessageAccessor,
  notice: (typeof CREDENTIAL_NOTICES)[number]
): string => {
  switch (notice) {
    case "email_change_failed": {
      return t("storefront.settings.email_change_failed");
    }

    case "email_change_requested": {
      return t("storefront.settings.email_change_requested");
    }

    case "email_disposable_domain": {
      return t("storefront.auth.errors.email_disposable_domain");
    }

    case "email_invalid": {
      return t("storefront.auth.fields.email_invalid");
    }

    case "email_refused": {
      return t("storefront.auth.errors.email_refused");
    }

    case "email_required": {
      return t("storefront.auth.fields.email_required");
    }

    case "password_change_failed": {
      return t("storefront.settings.password_change_failed");
    }

    case "password_changed": {
      return t("storefront.settings.password_changed");
    }

    case "password_mismatch": {
      return t("storefront.auth.errors.password_mismatch");
    }

    case "password_required": {
      return t("storefront.auth.fields.password_required");
    }

    case "password_unchanged": {
      return t("storefront.settings.password_unchanged");
    }

    default: {
      return notice satisfies never;
    }
  }
};

/** The wording of a linked-account notice, or `null` without the provider it is about. */
const linkedAccountNoticeMessage = (
  t: StorefrontMessageAccessor,
  notice: (typeof LINKED_ACCOUNT_NOTICES)[number],
  provider: SignInProvider | ""
): string | null => {
  switch (notice) {
    case "linked_account_last": {
      return t("storefront.settings.linked_account_last");
    }

    case "linked_account_link_already_linked": {
      return provider
        ? t("storefront.settings.linked_account_link_already_linked", {
            provider: SIGN_IN_PROVIDER_NAMES[provider],
          })
        : null;
    }

    case "linked_account_link_another_account": {
      return provider
        ? t("storefront.settings.linked_account_link_another_account", {
            provider: SIGN_IN_PROVIDER_NAMES[provider],
          })
        : null;
    }

    case "linked_account_link_failed": {
      return t("storefront.settings.linked_account_link_failed");
    }

    case "linked_account_link_unverified": {
      return provider
        ? t("storefront.settings.linked_account_link_unverified", {
            provider: SIGN_IN_PROVIDER_NAMES[provider],
          })
        : null;
    }

    case "linked_account_linked": {
      return provider
        ? t("storefront.settings.linked_account_linked", {
            provider: SIGN_IN_PROVIDER_NAMES[provider],
          })
        : null;
    }

    case "linked_account_unlink_failed": {
      return t("storefront.settings.linked_account_unlink_failed");
    }

    case "linked_account_unlinked": {
      return t("storefront.settings.linked_account_unlinked");
    }

    case "social_unavailable": {
      return t("storefront.auth.social.errors.unavailable");
    }

    default: {
      return notice satisfies never;
    }
  }
};

/** The wording of a two-step verification or passkey notice. */
const factorNoticeMessage = (
  t: StorefrontMessageAccessor,
  notice: (typeof FACTOR_NOTICES)[number]
): string => {
  switch (notice) {
    case "confirm_unconfirmed": {
      return t("storefront.settings.confirm_unconfirmed");
    }

    case "mfa_disable_failed": {
      return t("storefront.settings.mfa_disable_failed");
    }

    case "mfa_disable_in_console": {
      return t("storefront.settings.mfa_disable_in_console");
    }

    case "mfa_disable_unconfirmed": {
      return t("storefront.settings.mfa_disable_unconfirmed");
    }

    case "mfa_disabled": {
      return t("storefront.settings.mfa_disabled");
    }

    case "mfa_invalid_code": {
      return t("storefront.auth.two_step.errors.invalid_code_or_recovery_code");
    }

    case "mfa_locked": {
      return t("storefront.auth.two_step.errors.locked");
    }

    case "passkey_add_failed": {
      return t("storefront.settings.passkey_add_failed");
    }

    case "passkey_last": {
      return t("storefront.settings.passkey_last");
    }

    case "passkey_limit": {
      return t("storefront.settings.passkey_limit");
    }

    case "passkey_not_found": {
      return t("storefront.settings.passkey_not_found");
    }

    case "passkey_remove_failed": {
      return t("storefront.settings.passkey_remove_failed");
    }

    case "passkey_removed": {
      return t("storefront.settings.passkey_removed");
    }

    default: {
      return notice satisfies never;
    }
  }
};

/**
 * The wording of a {@link SettingsNotice}, or `null` for a notice about a
 * provider that does not name one, which has nothing to say.
 */
export const settingsNoticeMessage = (
  t: StorefrontMessageAccessor,
  notice: SettingsNotice,
  provider: SignInProvider | ""
): string | null => {
  if (isAccountNotice(notice)) {
    return accountNoticeMessage(t, notice);
  }

  if (isNotificationNotice(notice)) {
    return notificationNoticeMessage(t, notice);
  }

  if (isCredentialNotice(notice)) {
    return credentialNoticeMessage(t, notice);
  }

  if (isLinkedAccountNotice(notice)) {
    return linkedAccountNoticeMessage(t, notice, provider);
  }

  if (isFactorNotice(notice)) {
    return factorNoticeMessage(t, notice);
  }

  return notice === "invalid"
    ? t("errors.validation")
    : rpcNoticeMessage(t, notice);
};
