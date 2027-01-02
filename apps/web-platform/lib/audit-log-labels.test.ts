import { getLocales } from "@publira/i18n";
import { describe, expect, it } from "vitest";

import { getActorRoleLabel, getAuditActionOptions } from "./audit-log-labels";

const en = "en" as const;
const ja = "ja" as const;

describe("getAuditActionOptions", () => {
  it.each([
    ["audit_log_exported", "Downloaded the audit log as CSV"],
    ["platform_search_settings_updated", "Updated search settings"],
    ["platform_search_connection_tested", "Tested the search connection"],
    ["platform_storage_settings_updated", "Updated storage settings"],
    ["platform_storage_connection_tested", "Tested the storage connection"],
    ["platform_webpush_key_pair_generated", "Generated the Web Push key pair"],
    ["platform_webpush_subject_updated", "Updated the Web Push contact"],
    ["tenant_admin_invite_canceled", "Canceled a tenant member invitation"],
    ["tenant_admin_invite_resent", "Resent a tenant member invitation"],
    ["tenant_admin_invited", "Invited a tenant member"],
    [
      "tenant_console_password_sign_in_enabled",
      "Turned on password sign-in to a tenant's console",
    ],
    ["tenant_member_added", "Added a tenant member"],
    ["tenant_member_created", "Created a tenant member account"],
    [
      "tenant_member_mfa_reset",
      "Removed a member's multi-factor authentication",
    ],
    ["tenant_member_removed", "Removed a tenant member"],
    ["tenant_member_role_updated", "Changed a tenant member's role"],
    ["operator_identity_linked", "Linked a Google or Microsoft account"],
    ["operator_identity_signed_in", "Signed in with Google or Microsoft"],
    ["operator_identity_unlinked", "Unlinked a Google or Microsoft account"],
    [
      "platform_mail_event_settings_updated",
      "Updated bounce and complaint settings",
    ],
    ["platform_sign_in_settings_updated", "Updated sign-in providers"],
    [
      "platform_password_sign_in_disabled",
      "Turned off password sign-in to the Platform Console",
    ],
    [
      "platform_password_sign_in_enabled",
      "Turned on password sign-in to the Platform Console",
    ],
    [
      "platform_provider_mfa_accepted",
      "Left multi-factor authentication to Google and Microsoft",
    ],
    [
      "platform_provider_mfa_not_accepted",
      "Stopped leaving multi-factor authentication to Google and Microsoft",
    ],
    ["operator_mfa_enrolled", "Set up multi-factor authentication"],
    [
      "operator_mfa_verified",
      "Verified a sign-in with multi-factor authentication",
    ],
    ["operator_mfa_passkey_registered", "Added a passkey"],
    ["operator_mfa_passkey_removed", "Removed a passkey"],
    ["operator_mfa_passkey_renamed", "Renamed a passkey"],
    ["operator_passkey_signed_in", "Signed in with a passkey"],
    [
      "operator_passkey_sign_in_enabled",
      "Turned on sign-in with a passkey alone",
    ],
    ["operator_mfa_recovery_code_used", "Signed in with a recovery code"],
    ["operator_mfa_recovery_codes_regenerated", "Regenerated recovery codes"],
    ["operator_mfa_disabled", "Turned off multi-factor authentication"],
    ["operator_mfa_reset", "Removed an operator's multi-factor authentication"],
    ["operator_password_changed", "Changed the password"],
    ["operator_password_reset", "Reset the password"],
    ["operator_email_changed", "Changed the email address"],
    ["operator_reauthenticated", "Identity confirmed"],
  ])("offers %s in the action filter", async (value, label) => {
    const options = await getAuditActionOptions(en);

    expect(options).toContainEqual({ label, value });
  });

  it.each(getLocales())("words every option in %s", async (locale) => {
    const options = await getAuditActionOptions(locale);

    for (const { label, value } of options) {
      expect(label).not.toContain(value);
    }
  });

  it("sorts selectable options by the UI locale", async () => {
    const [jaOptions, enOptions] = await Promise.all([
      getAuditActionOptions(ja),
      getAuditActionOptions(en),
    ]);

    expect(jaOptions.some((item) => item.value === "operator_created")).toBe(
      true
    );
    expect(enOptions.some((item) => item.value === "tenant_created")).toBe(
      true
    );
    expect(jaOptions.map((item) => item.label)).toEqual(
      jaOptions
        .map((item) => item.label)
        .toSorted((left, right) => left.localeCompare(right, "ja"))
    );
    expect(enOptions.map((item) => item.label)).toEqual(
      enOptions
        .map((item) => item.label)
        .toSorted((left, right) => left.localeCompare(right, "en"))
    );
  });
});

describe("getActorRoleLabel", () => {
  it.each([
    ["system", "Command line"],
    ["platform_super_admin", "Super admin"],
    ["tenant_admin", "Tenant admin"],
    ["", "Not set"],
    ["unknown_role", "unknown_role"],
  ])("labels the %s actor role", async (role, label) => {
    await expect(getActorRoleLabel(role, en)).resolves.toBe(label);
  });

  it.each(getLocales())("words the system actor role in %s", async (locale) => {
    const label = await getActorRoleLabel("system", locale);

    expect(label).not.toBe("system");
  });
});
