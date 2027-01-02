import type { Locale } from "@publira/i18n";
import { isValidElement } from "react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageProps } from "#components/message";
import { getAuditActionOptions } from "#lib/audit-log-labels";

import { AuditActionName } from "./audit-action-name";

/** The locale the mocked `getLocale` answers with. */
interface LocaleState {
  locale: Locale;
}

const state = vi.hoisted((): LocaleState => ({ locale: "en" }));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve(state.locale),
}));

/** The text the element renders, resolving the `<Message>` it returns. */
const renderText = async (node: ReactNode): Promise<ReactNode> => {
  if (!isValidElement<MessageProps>(node)) {
    return node;
  }

  // SAFETY: the element the component returns is a `<Message>`, an async
  // function component taking `MessageProps`.
  const render = node.type as (props: MessageProps) => Promise<string>;

  return await render(node.props);
};

describe("AuditActionName", () => {
  beforeEach(() => {
    state.locale = "en";
  });

  it.each([
    ["operator_deactivated", "Deactivated an operator"],
    ["operator_deleted", "Deactivated an operator"],
    ["operator_unsuspended", "Lifted an operator's suspension"],
    ["operator_resumed", "Lifted an operator's suspension"],
    ["operator_mfa_reset", "Removed an operator's multi-factor authentication"],
    ["operator_mfa_passkey_registered", "Added a passkey"],
    ["operator_mfa_passkey_removed", "Removed a passkey"],
    ["operator_mfa_passkey_renamed", "Renamed a passkey"],
    ["operator_passkey_signed_in", "Signed in with a passkey"],
    [
      "operator_passkey_sign_in_enabled",
      "Turned on sign-in with a passkey alone",
    ],
    ["operator_updated", "Updated an operator"],
    ["tenant_suspended", "Suspended a tenant"],
    ["tenant_deletion_requested", "Started deleting a tenant"],
    ["tenant_deleted", "Deleted a tenant"],
    ["platform_email_settings_updated", "Updated SMTP settings"],
    ["platform_smtp_test_email_sent", "Sent an SMTP test email"],
    ["platform_settings_updated", "Updated platform settings"],
    ["tenant_admin_invite_canceled", "Canceled a tenant member invitation"],
    ["tenant_admin_invite_resent", "Resent a tenant member invitation"],
    ["tenant_admin_invited", "Invited a tenant member"],
    ["tenant_member_added", "Added a tenant member"],
    ["tenant_member_created", "Created a tenant member account"],
    [
      "tenant_member_mfa_reset",
      "Removed a member's multi-factor authentication",
    ],
    ["tenant_member_removed", "Removed a tenant member"],
    ["tenant_member_role_updated", "Changed a tenant member's role"],
  ])("names %s", async (action, name) => {
    await expect(renderText(AuditActionName({ action }))).resolves.toBe(name);
  });

  it("names every action the filter offers with the filter's label", async () => {
    const options = await getAuditActionOptions("en");

    const names = await Promise.all(
      options.map(({ value }) => renderText(AuditActionName({ action: value })))
    );

    expect(names).toEqual(options.map(({ label }) => label));
  });

  it("renders an action the console has no name for as it was recorded", async () => {
    await expect(
      renderText(AuditActionName({ action: "unknown_action" }))
    ).resolves.toBe("unknown_action");
  });

  it("says the action is unset when it is blank", async () => {
    await expect(renderText(AuditActionName({ action: " " }))).resolves.toBe(
      "Not set"
    );
  });

  it("follows the UI locale", async () => {
    state.locale = "ja";

    await expect(
      renderText(AuditActionName({ action: "tenant_member_added" }))
    ).resolves.toBe("テナントメンバーを追加");
  });
});
