import { formatDateTime } from "@publira/utils";
import { describe, expect, it } from "vitest";

import { loadEmailMessages } from "../messages";
import { renderEmail } from "../render";
import { tenantAdminInvitationDataSchema } from "./tenant-admin-invitation";

const invitationData = {
  expires_at: "2030-01-15T12:00:00Z",
  invite_url: "https://admin.example.com/accept-invite?token=abc",
  role: "tenant_admin",
  tenant_name: "Aoto Press",
};

describe("tenantAdminInvitationDataSchema", () => {
  it("accepts the four variables the design calls for", () => {
    expect(tenantAdminInvitationDataSchema.parse(invitationData)).toEqual(
      invitationData
    );
  });

  it("rejects a role that is not a console role", () => {
    const parsed = tenantAdminInvitationDataSchema.safeParse({
      ...invitationData,
      role: "tenant_owner",
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects a date and time without a zone", () => {
    const parsed = tenantAdminInvitationDataSchema.safeParse({
      ...invitationData,
      expires_at: "2030-01-15T12:00:00",
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects an empty tenant_name", () => {
    const parsed = tenantAdminInvitationDataSchema.safeParse({
      ...invitationData,
      tenant_name: "   ",
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects CR/LF in tenant_name", () => {
    const parsed = tenantAdminInvitationDataSchema.safeParse({
      ...invitationData,
      tenant_name: "Aoto Press\r\nBcc: injected@example.com",
    });

    expect(parsed.success).toBe(false);
  });
});

describe("TenantAdminInvitationEmail", () => {
  it("carries the tenant name, the invitation URL, and the expiry", async () => {
    const timeZone = "UTC";

    const result = await renderEmail({
      data: invitationData,
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "tenant_admin_invitation",
      timeZone,
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    const expires = formatDateTime(invitationData.expires_at, {
      locale: "en",
      timeZone,
    });

    expect(result.html).toContain(
      "You have been invited to the admin console of Aoto Press."
    );
    expect(result.html).not.toContain("Publira");
    expect(result.html).toContain("Accept invitation");
    expect(result.html).toContain(invitationData.invite_url);
    expect(result.html).toContain(expires);
    expect(result.html).toContain("If you were not expecting this email");
  });

  it.each([
    ["tenant_admin", "Admin invitation", "invited as a tenant admin of"],
    ["tenant_editor", "Editor invitation", "invited as an editor of"],
    ["tenant_auditor", "Auditor invitation", "invited as an auditor of"],
  ])(
    "a %s invitation names the role it grants",
    async (role, heading, body) => {
      const result = await renderEmail({
        data: { ...invitationData, role },
        locale: "en",
        messages: await loadEmailMessages("en"),
        template: "tenant_admin_invitation",
        timeZone: "UTC",
      });

      expect(result.ok).toBe(true);

      if (!result.ok) {
        return;
      }

      expect(result.html).toContain(heading);
      expect(result.html).toContain(body);
    }
  );

  it("expires_at is shown in the given timeZone", async () => {
    const timeZone = "America/Los_Angeles";

    const result = await renderEmail({
      data: invitationData,
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "tenant_admin_invitation",
      timeZone,
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    const expires = formatDateTime(invitationData.expires_at, {
      locale: "en",
      timeZone,
    });

    const tokyo = formatDateTime(invitationData.expires_at, {
      locale: "en",
      timeZone: "UTC",
    });

    expect(result.html).toContain(expires);
    expect(expires).not.toBe(tokyo);
  });
});
