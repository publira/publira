import { PASSWORD_MIN_LENGTH } from "@publira/utils/password";

import { Message } from "#components/message";
import { RpcNoticeMessage } from "#components/rpc-notice-message";
import {
  isAccountNotice,
  isCredentialNotice,
  isFactorNotice,
  isLinkedAccountNotice,
  isNotificationNotice,
} from "#lib/settings-notice";
import type {
  ACCOUNT_NOTICES,
  CREDENTIAL_NOTICES,
  FACTOR_NOTICES,
  LINKED_ACCOUNT_NOTICES,
  NOTIFICATION_NOTICES,
  SettingsNotice,
} from "#lib/settings-notice";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

/** The catalog's sentence for an account notice: the profile, the account deletion, and the copy of the reader's data. */
const AccountNoticeText = ({
  notice,
}: {
  notice: (typeof ACCOUNT_NOTICES)[number];
}) => {
  switch (notice) {
    case "birth_date_invalid": {
      return (
        <Message message="storefront.auth.fields.validation.birth_date_invalid" />
      );
    }

    case "data_export_gone": {
      return <Message message="storefront.settings.errors.data_export_gone" />;
    }

    case "data_export_in_progress": {
      return (
        <Message message="storefront.settings.errors.data_export_in_progress" />
      );
    }

    case "data_export_request_failed": {
      return (
        <Message message="storefront.settings.data_export_request_failed" />
      );
    }

    case "data_export_requested": {
      return <Message message="storefront.settings.data_export_requested" />;
    }

    case "data_export_storage_unavailable": {
      return (
        <Message message="storefront.settings.errors.data_export_storage_unavailable" />
      );
    }

    case "delete_failed": {
      return <Message message="storefront.settings.delete_failed" />;
    }

    case "delete_last_tenant_admin": {
      return (
        <Message message="storefront.settings.errors.delete_last_tenant_admin" />
      );
    }

    case "name_required": {
      return <Message message="storefront.settings.validation.name_required" />;
    }

    case "name_too_long": {
      return <Message message="storefront.settings.validation.name_too_long" />;
    }

    case "profile_update_failed": {
      return <Message message="storefront.settings.profile_update_failed" />;
    }

    case "profile_updated": {
      return <Message message="storefront.settings.profile_updated" />;
    }

    default: {
      return notice satisfies never;
    }
  }
};

/** The catalog's sentence for a notification preferences notice. */
const NotificationNoticeText = ({
  notice,
}: {
  notice: (typeof NOTIFICATION_NOTICES)[number];
}) => {
  switch (notice) {
    case "notification_preferences_invalid": {
      return (
        <Message message="storefront.settings.validation.notification_preferences_invalid" />
      );
    }

    case "notification_preferences_update_failed": {
      return (
        <Message message="storefront.settings.notification_preferences_update_failed" />
      );
    }

    case "notification_preferences_updated": {
      return (
        <Message message="storefront.settings.notification_preferences_updated" />
      );
    }

    default: {
      return notice satisfies never;
    }
  }
};

/** The catalog's sentence for an email address or password notice. */
const CredentialNoticeText = ({
  notice,
}: {
  notice: (typeof CREDENTIAL_NOTICES)[number];
}) => {
  switch (notice) {
    case "confirm_wrong_password": {
      return (
        <Message message="storefront.settings.errors.confirm_wrong_password" />
      );
    }

    case "email_change_failed": {
      return <Message message="storefront.settings.email_change_failed" />;
    }

    case "email_change_requested": {
      return <Message message="storefront.settings.email_change_requested" />;
    }

    case "email_disposable_domain": {
      return (
        <Message message="storefront.auth.errors.email_disposable_domain" />
      );
    }

    case "email_invalid": {
      return (
        <Message message="storefront.auth.fields.validation.email_invalid" />
      );
    }

    case "email_refused": {
      return <Message message="storefront.auth.errors.email_refused" />;
    }

    case "email_required": {
      return (
        <Message message="storefront.auth.fields.validation.email_required" />
      );
    }

    case "password_change_failed": {
      return <Message message="storefront.settings.password_change_failed" />;
    }

    case "password_changed": {
      return <Message message="storefront.settings.password_changed" />;
    }

    case "password_mismatch": {
      return <Message message="storefront.auth.validation.password_mismatch" />;
    }

    case "password_required": {
      return (
        <Message message="storefront.auth.fields.validation.password_required" />
      );
    }

    case "password_too_common": {
      return (
        <Message message="storefront.auth.fields.validation.password_too_common" />
      );
    }

    case "password_too_long": {
      return (
        <Message message="storefront.auth.fields.validation.password_too_long" />
      );
    }

    case "password_too_short": {
      return (
        <Message
          message="storefront.auth.fields.validation.password_too_short"
          values={{ count: PASSWORD_MIN_LENGTH }}
        />
      );
    }

    case "password_unchanged": {
      return (
        <Message message="storefront.settings.validation.password_unchanged" />
      );
    }

    default: {
      return notice satisfies never;
    }
  }
};

/** The catalog's sentence for a linked-account notice, or nothing without the provider it names. */
const LinkedAccountNoticeText = ({
  notice,
  provider,
}: {
  notice: (typeof LINKED_ACCOUNT_NOTICES)[number];
  provider: SignInProvider | "";
}) => {
  switch (notice) {
    case "linked_account_last": {
      return (
        <Message message="storefront.settings.errors.linked_account_last" />
      );
    }

    case "linked_account_link_already_linked": {
      return provider ? (
        <Message
          message="storefront.settings.errors.linked_account_link_already_linked"
          values={{ provider: SIGN_IN_PROVIDER_NAMES[provider] }}
        />
      ) : null;
    }

    case "linked_account_link_another_account": {
      return provider ? (
        <Message
          message="storefront.settings.errors.linked_account_link_another_account"
          values={{ provider: SIGN_IN_PROVIDER_NAMES[provider] }}
        />
      ) : null;
    }

    case "linked_account_link_failed": {
      return (
        <Message message="storefront.settings.linked_account_link_failed" />
      );
    }

    case "linked_account_link_unverified": {
      return provider ? (
        <Message
          message="storefront.settings.errors.linked_account_link_unverified"
          values={{ provider: SIGN_IN_PROVIDER_NAMES[provider] }}
        />
      ) : null;
    }

    case "linked_account_linked": {
      return provider ? (
        <Message
          message="storefront.settings.linked_account_linked"
          values={{ provider: SIGN_IN_PROVIDER_NAMES[provider] }}
        />
      ) : null;
    }

    case "linked_account_unlink_failed": {
      return (
        <Message message="storefront.settings.linked_account_unlink_failed" />
      );
    }

    case "linked_account_unlinked": {
      return <Message message="storefront.settings.linked_account_unlinked" />;
    }

    case "social_unavailable": {
      return <Message message="storefront.auth.social.errors.unavailable" />;
    }

    default: {
      return notice satisfies never;
    }
  }
};

/** The catalog's sentence for a multi-factor authentication or passkey notice. */
const FactorNoticeText = ({
  notice,
}: {
  notice: (typeof FACTOR_NOTICES)[number];
}) => {
  switch (notice) {
    case "confirm_unconfirmed": {
      return (
        <Message message="storefront.settings.errors.confirm_unconfirmed" />
      );
    }

    case "mfa_disable_failed": {
      return <Message message="storefront.settings.mfa_disable_failed" />;
    }

    case "mfa_disable_in_console": {
      return (
        <Message message="storefront.settings.errors.mfa_disable_in_console" />
      );
    }

    case "mfa_disable_unconfirmed": {
      return (
        <Message message="storefront.settings.errors.mfa_disable_unconfirmed" />
      );
    }

    case "mfa_disabled": {
      return <Message message="storefront.settings.mfa_disabled" />;
    }

    case "mfa_invalid_code": {
      return (
        <Message message="storefront.auth.two_step.errors.invalid_code_or_recovery_code" />
      );
    }

    case "mfa_locked": {
      return <Message message="storefront.auth.two_step.errors.locked" />;
    }

    case "passkey_add_failed": {
      return <Message message="storefront.settings.passkey_add_failed" />;
    }

    case "passkey_last": {
      return <Message message="storefront.settings.errors.passkey_last" />;
    }

    case "passkey_limit": {
      return <Message message="storefront.settings.errors.passkey_limit" />;
    }

    case "passkey_not_found": {
      return <Message message="storefront.settings.errors.passkey_not_found" />;
    }

    case "passkey_remove_failed": {
      return <Message message="storefront.settings.passkey_remove_failed" />;
    }

    case "passkey_removed": {
      return <Message message="storefront.settings.passkey_removed" />;
    }

    default: {
      return notice satisfies never;
    }
  }
};

/**
 * The catalog's sentence for a {@link SettingsNotice}, each spelled out where
 * it is rendered. The caller wraps it in the `<Suspense>` sized for it.
 */
export const SettingsNoticeText = ({
  notice,
  provider,
}: {
  notice: SettingsNotice;
  provider: SignInProvider | "";
}) => {
  if (isAccountNotice(notice)) {
    return <AccountNoticeText notice={notice} />;
  }

  if (isNotificationNotice(notice)) {
    return <NotificationNoticeText notice={notice} />;
  }

  if (isCredentialNotice(notice)) {
    return <CredentialNoticeText notice={notice} />;
  }

  if (isLinkedAccountNotice(notice)) {
    return <LinkedAccountNoticeText notice={notice} provider={provider} />;
  }

  if (isFactorNotice(notice)) {
    return <FactorNoticeText notice={notice} />;
  }

  return notice === "invalid" ? (
    <Message message="errors.validation" />
  ) : (
    <RpcNoticeMessage notice={notice} />
  );
};
