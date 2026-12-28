import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockCancelInvitation,
  mockCreateInvitation,
  mockGetAccessToken,
  mockRemoveMember,
  mockResendInvitation,
  mockUpdateRole,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCancelInvitation: vi.fn(),
  mockCreateInvitation: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockRemoveMember: vi.fn(),
  mockResendInvitation: vi.fn(),
  mockUpdateRole: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/tenant-members", () => ({
  cancelTenantAdminInvitation: mockCancelInvitation,
  createTenantAdminInvitation: mockCreateInvitation,
  removeTenantMember: mockRemoveMember,
  resendTenantAdminInvitation: mockResendInvitation,
  tenantAdminInvitationsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:admin-invitations`,
  tenantMembersCacheTag: (tenantId: string) => `tenant:${tenantId}:members`,
  updateTenantMemberRole: mockUpdateRole,
}));

const formData = (fields: Record<string, string>): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

beforeEach(() => {
  vi.clearAllMocks();
  mockGetAccessToken.mockResolvedValue("session-token");
});

describe("createTenantAdminInvitationAction", () => {
  it("announces the mail, naming the role, when an invitation was sent", async () => {
    mockCreateInvitation.mockResolvedValueOnce({
      ok: true,
      roleGrantedImmediately: false,
    });
    const { createTenantAdminInvitationAction } = await import("./actions");

    const result = await createTenantAdminInvitationAction(
      null,
      formData({ email: " new-editor@example.com ", role: "tenant_editor" })
    );

    expect(result).toEqual({
      message:
        "An invitation to become an editor was sent to new-editor@example.com.",
      ok: true,
    });
    expect(mockCreateInvitation).toHaveBeenCalledWith(
      {
        email: "new-editor@example.com",
        role: "tenant_editor",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:admin-invitations`
    );
  });

  // Nobody is mailed when the address already belongs to a user of the
  // tenant, so announcing a mail would send the admin to wait for one.
  it("says the role was granted when the address already had an account", async () => {
    mockCreateInvitation.mockResolvedValueOnce({
      ok: true,
      roleGrantedImmediately: true,
    });
    const { createTenantAdminInvitationAction } = await import("./actions");

    const result = await createTenantAdminInvitationAction(
      null,
      formData({ email: "reader@example.com", role: "tenant_auditor" })
    );

    expect(result).toEqual({
      message:
        "reader@example.com already has an account in this tenant and is now an auditor. No invitation email was sent.",
      ok: true,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:members`);
  });

  it("refuses an address that is not one", async () => {
    const { createTenantAdminInvitationAction } = await import("./actions");

    const result = await createTenantAdminInvitationAction(
      null,
      formData({ email: "not-an-address", role: "tenant_editor" })
    );

    expect(result).toEqual({
      fieldErrors: { email: "Check the email address format." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateInvitation).not.toHaveBeenCalled();
  });

  it("refuses a role the console does not hand out", async () => {
    const { createTenantAdminInvitationAction } = await import("./actions");

    const result = await createTenantAdminInvitationAction(
      null,
      formData({ email: "owner@example.com", role: "tenant_owner" })
    );

    expect(result).toEqual({
      fieldErrors: { role: "Choose a role." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateInvitation).not.toHaveBeenCalled();
  });
});

describe("updateTenantMemberRoleAction", () => {
  it("refuses a role the console does not hand out", async () => {
    const { updateTenantMemberRoleAction } = await import("./actions");

    const result = await updateTenantMemberRoleAction(
      null,
      formData({
        role: "tenant_owner",
        user_id: "018f0e6a-3000-7000-8000-000000000001",
      })
    );

    expect(result).toEqual({ message: "Choose a role.", ok: false });
    expect(mockUpdateRole).not.toHaveBeenCalled();
  });

  it("passes the API's refusal through unchanged", async () => {
    const refusal =
      "This member is the tenant's last tenant admin. Make someone else a tenant admin before changing this role.";

    mockUpdateRole.mockResolvedValueOnce({ message: refusal, ok: false });
    const { updateTenantMemberRoleAction } = await import("./actions");

    const result = await updateTenantMemberRoleAction(
      null,
      formData({
        role: "tenant_editor",
        user_id: "018f0e6a-3000-7000-8000-000000000001",
      })
    );

    expect(result).toEqual({ message: refusal, ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("saves the role and drops the member list", async () => {
    mockUpdateRole.mockResolvedValueOnce({ member: {}, ok: true });
    const { updateTenantMemberRoleAction } = await import("./actions");

    const result = await updateTenantMemberRoleAction(
      null,
      formData({
        role: "tenant_auditor",
        user_id: "018f0e6a-3000-7000-8000-000000000001",
      })
    );

    expect(result).toEqual({ message: "Role updated.", ok: true });
    expect(mockUpdateRole).toHaveBeenCalledWith(
      {
        role: "tenant_auditor",
        tenantId: TENANT_ID,
        userId: "018f0e6a-3000-7000-8000-000000000001",
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:members`);
  });
});

describe("removeTenantMemberAction", () => {
  it("removes the member and drops the member list", async () => {
    mockRemoveMember.mockResolvedValueOnce({
      ok: true,
      userId: "018f0e6a-3000-7000-8000-000000000001",
    });
    const { removeTenantMemberAction } = await import("./actions");

    const result = await removeTenantMemberAction(
      null,
      formData({ user_id: "018f0e6a-3000-7000-8000-000000000001" })
    );

    expect(result).toEqual({ message: "Member removed.", ok: true });
    expect(mockRemoveMember).toHaveBeenCalledWith(
      {
        tenantId: TENANT_ID,
        userId: "018f0e6a-3000-7000-8000-000000000001",
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:members`);
  });

  it("sends no request for a member ID that is not a UUID", async () => {
    const { removeTenantMemberAction } = await import("./actions");

    const result = await removeTenantMemberAction(
      null,
      formData({ user_id: "SeedUSERAAA1" })
    );

    expect(result?.ok).toBe(false);
    expect(mockRemoveMember).not.toHaveBeenCalled();
  });
});

const invitationId = "018f0e6a-4000-7000-8000-000000000001";

describe("resendTenantAdminInvitationAction", () => {
  it("sends the invitation again and drops the invitation list", async () => {
    mockResendInvitation.mockResolvedValueOnce({ ok: true });
    const { resendTenantAdminInvitationAction } = await import("./actions");

    const result = await resendTenantAdminInvitationAction(
      null,
      formData({ invitation_id: invitationId })
    );

    expect(result).toEqual({
      message: "The invitation was sent again.",
      ok: true,
    });
    expect(mockResendInvitation).toHaveBeenCalledWith(
      { invitationId, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:admin-invitations`
    );
  });

  it.each([
    ["names no invitation", " "],
    ["names an invitation by something other than its id", "INVITATION001"],
  ])("sends no request for a form that %s", async (_label, id) => {
    const { resendTenantAdminInvitationAction } = await import("./actions");

    const result = await resendTenantAdminInvitationAction(
      null,
      formData({ invitation_id: id })
    );

    expect(result).toEqual({
      message: "The invitation could not be identified. Reload the page.",
      ok: false,
    });
    expect(mockResendInvitation).not.toHaveBeenCalled();
  });

  it("passes the API's refusal through and drops nothing", async () => {
    const refusal = "This invitation has expired.";

    mockResendInvitation.mockResolvedValueOnce({ message: refusal, ok: false });
    const { resendTenantAdminInvitationAction } = await import("./actions");

    const result = await resendTenantAdminInvitationAction(
      null,
      formData({ invitation_id: invitationId })
    );

    expect(result).toEqual({ message: refusal, ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("cancelTenantAdminInvitationAction", () => {
  it("cancels the invitation and drops the invitation list", async () => {
    mockCancelInvitation.mockResolvedValueOnce({ ok: true });
    const { cancelTenantAdminInvitationAction } = await import("./actions");

    const result = await cancelTenantAdminInvitationAction(
      null,
      formData({ invitation_id: invitationId })
    );

    expect(result).toEqual({ message: "Invitation canceled.", ok: true });
    expect(mockCancelInvitation).toHaveBeenCalledWith(
      { invitationId, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:admin-invitations`
    );
  });

  it.each([
    ["names no invitation", ""],
    ["names an invitation by something other than its id", "INVITATION001"],
  ])("sends no request for a form that %s", async (_label, id) => {
    const { cancelTenantAdminInvitationAction } = await import("./actions");

    const result = await cancelTenantAdminInvitationAction(
      null,
      formData({ invitation_id: id })
    );

    expect(result).toEqual({
      message: "The invitation could not be identified. Reload the page.",
      ok: false,
    });
    expect(mockCancelInvitation).not.toHaveBeenCalled();
  });

  it("passes the API's refusal through and drops nothing", async () => {
    const refusal = "This invitation was already accepted.";

    mockCancelInvitation.mockResolvedValueOnce({ message: refusal, ok: false });
    const { cancelTenantAdminInvitationAction } = await import("./actions");

    const result = await cancelTenantAdminInvitationAction(
      null,
      formData({ invitation_id: invitationId })
    );

    expect(result).toEqual({ message: refusal, ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const expectNothingSent = () => {
  expect(mockUpdateRole).not.toHaveBeenCalled();
  expect(mockRemoveMember).not.toHaveBeenCalled();
  expect(mockCreateInvitation).not.toHaveBeenCalled();
  expect(mockResendInvitation).not.toHaveBeenCalled();
  expect(mockCancelInvitation).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  const writes = [
    [
      "updateTenantMemberRoleAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantMemberRoleAction(
          null,
          formData({
            role: "tenant_editor",
            user_id: "018f0e6a-3000-7000-8000-000000000001",
          })
        ),
    ],
    [
      "removeTenantMemberAction",
      async (actions: typeof import("./actions")) =>
        await actions.removeTenantMemberAction(
          null,
          formData({ user_id: "018f0e6a-3000-7000-8000-000000000001" })
        ),
    ],
    [
      "createTenantAdminInvitationAction",
      async (actions: typeof import("./actions")) =>
        await actions.createTenantAdminInvitationAction(
          null,
          formData({ email: "new-editor@example.com", role: "tenant_editor" })
        ),
    ],
    [
      "resendTenantAdminInvitationAction",
      async (actions: typeof import("./actions")) =>
        await actions.resendTenantAdminInvitationAction(
          null,
          formData({ invitation_id: invitationId })
        ),
    ],
    [
      "cancelTenantAdminInvitationAction",
      async (actions: typeof import("./actions")) =>
        await actions.cancelTenantAdminInvitationAction(
          null,
          formData({ invitation_id: invitationId })
        ),
    ],
  ] as const;

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (_name, run) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(run(await import("./actions"))).rejects.toThrow(
        "cross-origin request"
      );

      expectNothingSent();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken);

      await expectSignInRedirect(run(await import("./actions")));

      expectNothingSent();
    }
  );
});
