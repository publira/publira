import type { Locale } from "@publira/i18n";

import { getMessagesFor } from "./messages";
import { getOperatorRoleLabel } from "./operator-labels";
import { getTenantRoleLabel } from "./tenant-labels";

/** The action filter's options, sorted by label in the UI locale. */
export const getAuditActionOptions = async (
  locale: Locale
): Promise<{ label: string; value: string }[]> => {
  const t = await getMessagesFor(locale);

  return [
    {
      label: t("platform.audit.actions.audit_log_exported"),
      value: "audit_log_exported",
    },
    {
      label: t("platform.audit.actions.operator_created"),
      value: "operator_created",
    },
    {
      label: t("platform.audit.actions.operator_deactivated"),
      value: "operator_deactivated",
    },
    {
      label: t("platform.audit.actions.operator_identity_linked"),
      value: "operator_identity_linked",
    },
    {
      label: t("platform.audit.actions.operator_identity_signed_in"),
      value: "operator_identity_signed_in",
    },
    {
      label: t("platform.audit.actions.operator_identity_unlinked"),
      value: "operator_identity_unlinked",
    },
    {
      label: t("platform.audit.actions.operator_mfa_disabled"),
      value: "operator_mfa_disabled",
    },
    {
      label: t("platform.audit.actions.operator_mfa_enrolled"),
      value: "operator_mfa_enrolled",
    },
    {
      label: t("platform.audit.actions.operator_mfa_passkey_registered"),
      value: "operator_mfa_passkey_registered",
    },
    {
      label: t("platform.audit.actions.operator_mfa_passkey_removed"),
      value: "operator_mfa_passkey_removed",
    },
    {
      label: t("platform.audit.actions.operator_mfa_passkey_renamed"),
      value: "operator_mfa_passkey_renamed",
    },
    {
      label: t("platform.audit.actions.operator_mfa_recovery_code_used"),
      value: "operator_mfa_recovery_code_used",
    },
    {
      label: t(
        "platform.audit.actions.operator_mfa_recovery_codes_regenerated"
      ),
      value: "operator_mfa_recovery_codes_regenerated",
    },
    {
      label: t("platform.audit.actions.operator_mfa_reset"),
      value: "operator_mfa_reset",
    },
    {
      label: t("platform.audit.actions.operator_mfa_verified"),
      value: "operator_mfa_verified",
    },
    {
      label: t("platform.audit.actions.operator_passkey_signed_in"),
      value: "operator_passkey_signed_in",
    },
    {
      label: t("platform.audit.actions.operator_passkey_sign_in_enabled"),
      value: "operator_passkey_sign_in_enabled",
    },
    {
      label: t("platform.audit.actions.operator_password_changed"),
      value: "operator_password_changed",
    },
    {
      label: t("platform.audit.actions.operator_password_reset"),
      value: "operator_password_reset",
    },
    {
      label: t("platform.audit.actions.operator_email_changed"),
      value: "operator_email_changed",
    },
    {
      label: t("platform.audit.actions.operator_reauthenticated"),
      value: "operator_reauthenticated",
    },
    {
      label: t("platform.audit.actions.operator_suspended"),
      value: "operator_suspended",
    },
    {
      label: t("platform.audit.actions.operator_unsuspended"),
      value: "operator_unsuspended",
    },
    {
      label: t("platform.audit.actions.operator_updated"),
      value: "operator_updated",
    },
    {
      label: t("platform.audit.actions.platform_email_settings_updated"),
      value: "platform_email_settings_updated",
    },
    {
      label: t("platform.audit.actions.platform_mail_event_settings_updated"),
      value: "platform_mail_event_settings_updated",
    },
    {
      label: t("platform.audit.actions.platform_password_sign_in_disabled"),
      value: "platform_password_sign_in_disabled",
    },
    {
      label: t("platform.audit.actions.platform_password_sign_in_enabled"),
      value: "platform_password_sign_in_enabled",
    },
    {
      label: t("platform.audit.actions.platform_policy_updated"),
      value: "platform_policy_updated",
    },
    {
      label: t("platform.audit.actions.platform_provider_mfa_accepted"),
      value: "platform_provider_mfa_accepted",
    },
    {
      label: t("platform.audit.actions.platform_provider_mfa_not_accepted"),
      value: "platform_provider_mfa_not_accepted",
    },
    {
      label: t("platform.audit.actions.platform_retention_defaults_updated"),
      value: "platform_retention_defaults_updated",
    },
    {
      label: t("platform.audit.actions.platform_search_connection_tested"),
      value: "platform_search_connection_tested",
    },
    {
      label: t("platform.audit.actions.platform_search_settings_updated"),
      value: "platform_search_settings_updated",
    },
    {
      label: t("platform.audit.actions.platform_settings_updated"),
      value: "platform_settings_updated",
    },
    {
      label: t("platform.audit.actions.platform_sign_in_settings_updated"),
      value: "platform_sign_in_settings_updated",
    },
    {
      label: t("platform.audit.actions.platform_smtp_test_email_sent"),
      value: "platform_smtp_test_email_sent",
    },
    {
      label: t("platform.audit.actions.platform_storage_connection_tested"),
      value: "platform_storage_connection_tested",
    },
    {
      label: t("platform.audit.actions.platform_storage_settings_updated"),
      value: "platform_storage_settings_updated",
    },
    {
      label: t("platform.audit.actions.platform_webpush_key_pair_generated"),
      value: "platform_webpush_key_pair_generated",
    },
    {
      label: t("platform.audit.actions.platform_webpush_subject_updated"),
      value: "platform_webpush_subject_updated",
    },
    {
      label: t("platform.audit.actions.tenant_admin_invite_canceled"),
      value: "tenant_admin_invite_canceled",
    },
    {
      label: t("platform.audit.actions.tenant_admin_invite_resent"),
      value: "tenant_admin_invite_resent",
    },
    {
      label: t("platform.audit.actions.tenant_admin_invited"),
      value: "tenant_admin_invited",
    },
    {
      label: t(
        "platform.audit.actions.tenant_console_password_sign_in_enabled"
      ),
      value: "tenant_console_password_sign_in_enabled",
    },
    {
      label: t("platform.audit.actions.tenant_created"),
      value: "tenant_created",
    },
    {
      label: t("platform.audit.actions.tenant_deleted"),
      value: "tenant_deleted",
    },
    {
      label: t("platform.audit.actions.tenant_deletion_requested"),
      value: "tenant_deletion_requested",
    },
    {
      label: t("platform.audit.actions.tenant_info_updated"),
      value: "tenant_info_updated",
    },
    {
      label: t("platform.audit.actions.tenant_member_added"),
      value: "tenant_member_added",
    },
    {
      label: t("platform.audit.actions.tenant_member_created"),
      value: "tenant_member_created",
    },
    {
      label: t("platform.audit.actions.tenant_member_mfa_reset"),
      value: "tenant_member_mfa_reset",
    },
    {
      label: t("platform.audit.actions.tenant_member_removed"),
      value: "tenant_member_removed",
    },
    {
      label: t("platform.audit.actions.tenant_member_role_updated"),
      value: "tenant_member_role_updated",
    },
    {
      label: t("platform.audit.actions.tenant_resumed"),
      value: "tenant_resumed",
    },
    {
      label: t("platform.audit.actions.tenant_suspended"),
      value: "tenant_suspended",
    },
    { label: t("platform.audit.actions.user_deleted"), value: "user_deleted" },
    {
      label: t("platform.audit.actions.user_suspended"),
      value: "user_suspended",
    },
    {
      label: t("platform.audit.actions.user_unsuspended"),
      value: "user_unsuspended",
    },
  ].toSorted((left, right) => left.label.localeCompare(right.label, locale));
};

/**
 * The actor role an audit entry recorded. `system` is an entry with no
 * operator, which on the platform side only `publiractl` writes.
 */
export const getActorRoleLabel = async (
  role: string,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (!role) {
    return t("platform.audit.unset");
  }

  const operatorLabel = await getOperatorRoleLabel(role, locale);

  if (operatorLabel !== role) {
    return operatorLabel;
  }

  const tenantLabel = await getTenantRoleLabel(role, locale);

  if (tenantLabel !== role) {
    return tenantLabel;
  }

  return role === "system" ? t("platform.audit.actor_system") : role;
};
