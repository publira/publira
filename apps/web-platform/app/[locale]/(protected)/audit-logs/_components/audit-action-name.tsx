import { Message } from "#components/message";

/** An action on the audit log itself. */
const auditLogActionName = (action: string) =>
  action === "audit_log_exported" ? (
    <Message message="platform.audit.actions.audit_log_exported" />
  ) : null;

/** An action on the provider accounts an operator signs in with. */
const operatorIdentityActionName = (action: string) => {
  switch (action) {
    case "operator_identity_linked": {
      return (
        <Message message="platform.audit.actions.operator_identity_linked" />
      );
    }

    case "operator_identity_signed_in": {
      return (
        <Message message="platform.audit.actions.operator_identity_signed_in" />
      );
    }

    case "operator_identity_unlinked": {
      return (
        <Message message="platform.audit.actions.operator_identity_unlinked" />
      );
    }

    default: {
      return null;
    }
  }
};

/** An action on the second factors an operator signs in with. */
const operatorMfaActionName = (action: string) => {
  switch (action) {
    case "operator_mfa_disabled": {
      return <Message message="platform.audit.actions.operator_mfa_disabled" />;
    }

    case "operator_mfa_enrolled": {
      return <Message message="platform.audit.actions.operator_mfa_enrolled" />;
    }

    case "operator_mfa_passkey_registered": {
      return (
        <Message message="platform.audit.actions.operator_mfa_passkey_registered" />
      );
    }

    case "operator_mfa_passkey_removed": {
      return (
        <Message message="platform.audit.actions.operator_mfa_passkey_removed" />
      );
    }

    case "operator_mfa_passkey_renamed": {
      return (
        <Message message="platform.audit.actions.operator_mfa_passkey_renamed" />
      );
    }

    case "operator_mfa_recovery_code_used": {
      return (
        <Message message="platform.audit.actions.operator_mfa_recovery_code_used" />
      );
    }

    case "operator_mfa_recovery_codes_regenerated": {
      return (
        <Message message="platform.audit.actions.operator_mfa_recovery_codes_regenerated" />
      );
    }

    case "operator_mfa_reset": {
      return <Message message="platform.audit.actions.operator_mfa_reset" />;
    }

    case "operator_mfa_verified": {
      return <Message message="platform.audit.actions.operator_mfa_verified" />;
    }

    case "operator_passkey_signed_in": {
      return (
        <Message message="platform.audit.actions.operator_passkey_signed_in" />
      );
    }

    case "operator_passkey_sign_in_enabled": {
      return (
        <Message message="platform.audit.actions.operator_passkey_sign_in_enabled" />
      );
    }

    default: {
      return null;
    }
  }
};

/** An action on an operator. */
const operatorActionName = (action: string) => {
  switch (action) {
    case "operator_created": {
      return <Message message="platform.audit.actions.operator_created" />;
    }

    // Entries written before deactivating was recorded under its own name
    // still carry operator_deleted.
    case "operator_deactivated":
    case "operator_deleted": {
      return <Message message="platform.audit.actions.operator_deactivated" />;
    }

    case "operator_email_changed": {
      return (
        <Message message="platform.audit.actions.operator_email_changed" />
      );
    }

    case "operator_password_changed": {
      return (
        <Message message="platform.audit.actions.operator_password_changed" />
      );
    }

    case "operator_password_reset": {
      return (
        <Message message="platform.audit.actions.operator_password_reset" />
      );
    }

    case "operator_reauthenticated": {
      return (
        <Message message="platform.audit.actions.operator_reauthenticated" />
      );
    }

    case "operator_suspended": {
      return <Message message="platform.audit.actions.operator_suspended" />;
    }

    // Entries written before lifting a suspension was recorded under its own
    // name still carry operator_resumed.
    case "operator_resumed":
    case "operator_unsuspended": {
      return <Message message="platform.audit.actions.operator_unsuspended" />;
    }

    case "operator_updated": {
      return <Message message="platform.audit.actions.operator_updated" />;
    }

    default: {
      return null;
    }
  }
};

/** An action on the platform-wide settings. */
const platformActionName = (action: string) => {
  switch (action) {
    case "platform_email_settings_updated": {
      return (
        <Message message="platform.audit.actions.platform_email_settings_updated" />
      );
    }

    case "platform_mail_event_settings_updated": {
      return (
        <Message message="platform.audit.actions.platform_mail_event_settings_updated" />
      );
    }

    case "platform_password_sign_in_disabled": {
      return (
        <Message message="platform.audit.actions.platform_password_sign_in_disabled" />
      );
    }

    case "platform_password_sign_in_enabled": {
      return (
        <Message message="platform.audit.actions.platform_password_sign_in_enabled" />
      );
    }

    case "platform_policy_updated": {
      return (
        <Message message="platform.audit.actions.platform_policy_updated" />
      );
    }

    case "platform_provider_mfa_accepted": {
      return (
        <Message message="platform.audit.actions.platform_provider_mfa_accepted" />
      );
    }

    case "platform_provider_mfa_not_accepted": {
      return (
        <Message message="platform.audit.actions.platform_provider_mfa_not_accepted" />
      );
    }

    case "platform_retention_defaults_updated": {
      return (
        <Message message="platform.audit.actions.platform_retention_defaults_updated" />
      );
    }

    case "platform_search_connection_tested": {
      return (
        <Message message="platform.audit.actions.platform_search_connection_tested" />
      );
    }

    case "platform_search_settings_updated": {
      return (
        <Message message="platform.audit.actions.platform_search_settings_updated" />
      );
    }

    case "platform_settings_updated": {
      return (
        <Message message="platform.audit.actions.platform_settings_updated" />
      );
    }

    case "platform_sign_in_settings_updated": {
      return (
        <Message message="platform.audit.actions.platform_sign_in_settings_updated" />
      );
    }

    case "platform_smtp_test_email_sent": {
      return (
        <Message message="platform.audit.actions.platform_smtp_test_email_sent" />
      );
    }

    case "platform_storage_connection_tested": {
      return (
        <Message message="platform.audit.actions.platform_storage_connection_tested" />
      );
    }

    case "platform_storage_settings_updated": {
      return (
        <Message message="platform.audit.actions.platform_storage_settings_updated" />
      );
    }

    case "platform_webpush_key_pair_generated": {
      return (
        <Message message="platform.audit.actions.platform_webpush_key_pair_generated" />
      );
    }

    case "platform_webpush_subject_updated": {
      return (
        <Message message="platform.audit.actions.platform_webpush_subject_updated" />
      );
    }

    default: {
      return null;
    }
  }
};

/** An action on a tenant, its members, or its admin invitations. */
const tenantActionName = (action: string) => {
  switch (action) {
    case "tenant_admin_invite_canceled": {
      return (
        <Message message="platform.audit.actions.tenant_admin_invite_canceled" />
      );
    }

    case "tenant_admin_invite_resent": {
      return (
        <Message message="platform.audit.actions.tenant_admin_invite_resent" />
      );
    }

    case "tenant_admin_invited": {
      return <Message message="platform.audit.actions.tenant_admin_invited" />;
    }

    case "tenant_console_password_sign_in_enabled": {
      return (
        <Message message="platform.audit.actions.tenant_console_password_sign_in_enabled" />
      );
    }

    case "tenant_created": {
      return <Message message="platform.audit.actions.tenant_created" />;
    }

    case "tenant_deleted": {
      return <Message message="platform.audit.actions.tenant_deleted" />;
    }

    case "tenant_deletion_requested": {
      return (
        <Message message="platform.audit.actions.tenant_deletion_requested" />
      );
    }

    case "tenant_info_updated": {
      return <Message message="platform.audit.actions.tenant_info_updated" />;
    }

    case "tenant_member_added": {
      return <Message message="platform.audit.actions.tenant_member_added" />;
    }

    case "tenant_member_created": {
      return <Message message="platform.audit.actions.tenant_member_created" />;
    }

    case "tenant_member_mfa_reset": {
      return (
        <Message message="platform.audit.actions.tenant_member_mfa_reset" />
      );
    }

    case "tenant_member_removed": {
      return <Message message="platform.audit.actions.tenant_member_removed" />;
    }

    case "tenant_member_role_updated": {
      return (
        <Message message="platform.audit.actions.tenant_member_role_updated" />
      );
    }

    case "tenant_resumed": {
      return <Message message="platform.audit.actions.tenant_resumed" />;
    }

    case "tenant_suspended": {
      return <Message message="platform.audit.actions.tenant_suspended" />;
    }

    default: {
      return null;
    }
  }
};

/** An action on a user. */
const userActionName = (action: string) => {
  switch (action) {
    case "user_deleted": {
      return <Message message="platform.audit.actions.user_deleted" />;
    }

    case "user_suspended": {
      return <Message message="platform.audit.actions.user_suspended" />;
    }

    case "user_unsuspended": {
      return <Message message="platform.audit.actions.user_unsuspended" />;
    }

    default: {
      return null;
    }
  }
};

/** An audit action's name, or the action itself when the console has none. */
export const AuditActionName = ({ action }: { action: string }) => {
  const normalized = action.trim();

  if (!normalized) {
    return <Message message="platform.audit.unset" />;
  }

  return (
    auditLogActionName(normalized) ??
    operatorIdentityActionName(normalized) ??
    operatorMfaActionName(normalized) ??
    operatorActionName(normalized) ??
    platformActionName(normalized) ??
    tenantActionName(normalized) ??
    userActionName(normalized) ??
    normalized
  );
};
