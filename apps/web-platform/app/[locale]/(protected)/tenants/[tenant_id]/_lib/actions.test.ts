import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as LocaleModule from "#lib/locale";
import type * as StepUpModule from "#lib/step-up";

const {
  mockAddPlatformTenantMember,
  mockAssertSameOrigin,
  mockCancelPlatformTenantAdminInvitation,
  mockCreatePlatformTenantAdminInvitation,
  mockDeletePlatformTenant,
  mockGetPlatformLocale,
  mockRefresh,
  mockRemovePlatformTenantMember,
  mockResendPlatformTenantAdminInvitation,
  mockResolveAccessToken,
  mockResumePlatformTenant,
  mockSuspendPlatformTenant,
  mockUpdatePlatformTenant,
  mockUpdatePlatformTenantMemberRole,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAddPlatformTenantMember: vi.fn(),
  mockAssertSameOrigin: vi.fn(),
  mockCancelPlatformTenantAdminInvitation: vi.fn(),
  mockCreatePlatformTenantAdminInvitation: vi.fn(),
  mockDeletePlatformTenant: vi.fn(),
  mockGetPlatformLocale: vi.fn(),
  mockRefresh: vi.fn(),
  mockRemovePlatformTenantMember: vi.fn(),
  mockResendPlatformTenantAdminInvitation: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockResumePlatformTenant: vi.fn(),
  mockSuspendPlatformTenant: vi.fn(),
  mockUpdatePlatformTenant: vi.fn(),
  mockUpdatePlatformTenantMemberRole: vi.fn(),
  mockUpdateTag: vi.fn<(tag: string) => void>(),
}));

// This browser holds a step-up token, so each Action reaches the call it
// makes; asking before the call is `lib/reauthentication.test.ts`'s.
vi.mock("#lib/step-up", async (importOriginal) => ({
  ...(await importOriginal<typeof StepUpModule>()),
  hasStepUpToken: () => Promise.resolve(true),
}));

vi.mock("next/cache", () => ({
  refresh: mockRefresh,
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return { ...actual, getPlatformLocale: mockGetPlatformLocale };
});

vi.mock("#lib/tenants", () => ({
  addPlatformTenantMember: mockAddPlatformTenantMember,
  cancelPlatformTenantAdminInvitation: mockCancelPlatformTenantAdminInvitation,
  createPlatformTenantAdminInvitation: mockCreatePlatformTenantAdminInvitation,
  deletePlatformTenant: mockDeletePlatformTenant,
  platformTenantsCacheTag: "platform:tenants",
  removePlatformTenantMember: mockRemovePlatformTenantMember,
  resendPlatformTenantAdminInvitation: mockResendPlatformTenantAdminInvitation,
  resumePlatformTenant: mockResumePlatformTenant,
  suspendPlatformTenant: mockSuspendPlatformTenant,
  updatePlatformTenant: mockUpdatePlatformTenant,
  updatePlatformTenantMemberRole: mockUpdatePlatformTenantMemberRole,
}));

vi.mock("#lib/users", () => ({ platformEndUsersCacheTag: "platform:users" }));

vi.mock("#lib/dashboard", () => ({
  platformDashboardCacheTag: "platform:dashboard",
}));

vi.mock("#lib/audit-logs", () => ({
  platformAuditLogsCacheTag: "platform:audit-logs",
}));

const formData = (fields: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }

  return data;
};

const clearedTags = (): string[] =>
  mockUpdateTag.mock.calls.map(([tag]) => tag);

describe("tenant detail actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    // `withPlatformSessionReauth` resolves the session before the mutation
    // runs; without a token every Action under test would redirect to /login.
    mockResolveAccessToken.mockResolvedValue("session-token");
    mockGetPlatformLocale.mockResolvedValue("en");
  });

  it("suspending a tenant calls only its own RPC with the tenant ID and clears the tenants, the dashboard, and the audit log", async () => {
    mockSuspendPlatformTenant.mockResolvedValueOnce({ ok: true });

    const { suspendTenantAction } = await import("./actions");

    await expect(
      suspendTenantAction(
        null,
        formData({ tenant_id: "01a0deb5-0000-7000-8000-000000000002" })
      )
    ).resolves.toEqual({ message: "", ok: true });

    expect(mockSuspendPlatformTenant).toHaveBeenCalledExactlyOnceWith(
      "01a0deb5-0000-7000-8000-000000000002",
      "en"
    );
    expect(mockResumePlatformTenant).not.toHaveBeenCalled();
    expect(clearedTags()).toEqual([
      "platform:tenants",
      "platform:dashboard",
      "platform:audit-logs",
    ]);
  });

  it("resuming a tenant calls only its own RPC with the tenant ID and clears the tenants, the dashboard, and the audit log", async () => {
    mockResumePlatformTenant.mockResolvedValueOnce({ ok: true });

    const { resumeTenantAction } = await import("./actions");

    await expect(
      resumeTenantAction(
        null,
        formData({ tenant_id: "01a0deb5-0000-7000-8000-000000000002" })
      )
    ).resolves.toEqual({ message: "", ok: true });

    expect(mockResumePlatformTenant).toHaveBeenCalledExactlyOnceWith(
      "01a0deb5-0000-7000-8000-000000000002",
      "en"
    );
    expect(mockSuspendPlatformTenant).not.toHaveBeenCalled();
    expect(clearedTags()).toEqual([
      "platform:tenants",
      "platform:dashboard",
      "platform:audit-logs",
    ]);
  });

  it.each([
    ["suspendTenantAction", mockSuspendPlatformTenant],
    ["resumeTenantAction", mockResumePlatformTenant],
  ] as const)(
    "%s answers with the refusal the API met and clears nothing",
    async (name, mockChange) => {
      mockChange.mockResolvedValueOnce({
        message:
          "You do not have permission to perform this action. Go back or use an account that does.",
        ok: false,
      });

      const actions = await import("./actions");

      await expect(
        actions[name](
          null,
          formData({ tenant_id: "01a0deb5-0000-7000-8000-000000000002" })
        )
      ).resolves.toEqual({
        message:
          "You do not have permission to perform this action. Go back or use an account that does.",
        ok: false,
      });
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it("deleting a tenant sends the name as it was typed and clears the tenants, the dashboard, and the audit log", async () => {
    mockDeletePlatformTenant.mockResolvedValueOnce({ ok: true });

    const { deleteTenantAction } = await import("./actions");

    await expect(
      deleteTenantAction(
        null,
        formData({
          tenant_id: "01a0deb5-0000-7000-8000-000000000002",
          tenant_name_confirmation: " Blue Maple ",
        })
      )
    ).resolves.toEqual({
      message: "The tenant will be deleted shortly.",
      ok: true,
    });

    expect(mockDeletePlatformTenant).toHaveBeenCalledWith(
      "01a0deb5-0000-7000-8000-000000000002",
      " Blue Maple ",
      "en"
    );
    expect(clearedTags()).toEqual([
      "platform:tenants",
      "platform:dashboard",
      "platform:audit-logs",
    ]);
  });

  it("deleting a tenant answers with the refusal the request met", async () => {
    mockDeletePlatformTenant.mockResolvedValueOnce({
      message: "The name does not match.",
      ok: false,
    });

    const { deleteTenantAction } = await import("./actions");

    await expect(
      deleteTenantAction(
        null,
        formData({
          tenant_id: "01a0deb5-0000-7000-8000-000000000002",
          tenant_name_confirmation: "Blue",
        })
      )
    ).resolves.toEqual({ message: "The name does not match.", ok: false });
  });

  it("deleting a tenant with no name typed sends no request", async () => {
    const { deleteTenantAction } = await import("./actions");

    const result = await deleteTenantAction(
      null,
      formData({
        tenant_id: "01a0deb5-0000-7000-8000-000000000002",
        tenant_name_confirmation: "",
      })
    );

    expect(result?.ok).toBe(false);
    expect(mockDeletePlatformTenant).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("renaming a tenant also clears the end users and the dashboard, whose rows name the tenant", async () => {
    mockUpdatePlatformTenant.mockResolvedValueOnce({ ok: true });

    const { updateTenantNameAction } = await import("./actions");

    await updateTenantNameAction(
      null,
      formData({
        tenant_id: "01a0deb5-0000-7000-8000-000000000002",
        tenant_name: "Renamed Tenant",
      })
    );

    expect(clearedTags()).toEqual([
      "platform:tenants",
      "platform:users",
      "platform:dashboard",
      "platform:audit-logs",
    ]);
  });

  it("renaming a tenant sends the name alone, so its domain and admin domain stay as they are", async () => {
    mockUpdatePlatformTenant.mockResolvedValueOnce({ ok: true });

    const { updateTenantNameAction } = await import("./actions");

    await expect(
      updateTenantNameAction(
        null,
        formData({
          tenant_id: "01a0deb5-0000-7000-8000-000000000002",
          tenant_name: "Renamed Tenant",
        })
      )
    ).resolves.toMatchObject({ ok: true });

    expect(mockUpdatePlatformTenant).toHaveBeenCalledWith(
      "01a0deb5-0000-7000-8000-000000000002",
      { name: "Renamed Tenant" },
      "en"
    );
  });

  it("moving a tenant sends its hosts alone, so its name stays as it is", async () => {
    mockUpdatePlatformTenant.mockResolvedValueOnce({ ok: true });

    const { updateTenantDomainAction } = await import("./actions");

    await expect(
      updateTenantDomainAction(
        null,
        formData({
          tenant_admin_domain: "console.example.net",
          tenant_domain: "renamed.example.com",
          tenant_id: "01a0deb5-0000-7000-8000-000000000002",
          tenant_image_domain: "images.example.net",
        })
      )
    ).resolves.toMatchObject({ ok: true });

    expect(mockUpdatePlatformTenant).toHaveBeenCalledWith(
      "01a0deb5-0000-7000-8000-000000000002",
      {
        adminDomain: "console.example.net",
        domain: "renamed.example.com",
        imageDomain: "images.example.net",
      },
      "en"
    );
  });

  it("changing a tenant's domain clears the tenants and the audit log", async () => {
    mockUpdatePlatformTenant.mockResolvedValueOnce({ ok: true });

    const { updateTenantDomainAction } = await import("./actions");

    await updateTenantDomainAction(
      null,
      formData({
        tenant_domain: "renamed.example.com",
        tenant_id: "01a0deb5-0000-7000-8000-000000000002",
      })
    );

    expect(clearedTags()).toEqual(["platform:tenants", "platform:audit-logs"]);
  });

  it("adding or removing a member re-renders the screen and clears the end users, the dashboard, and the audit log", async () => {
    mockAddPlatformTenantMember.mockResolvedValueOnce({ ok: true });
    mockRemovePlatformTenantMember.mockResolvedValueOnce({ ok: true });

    const { addTenantMemberAction, removeTenantMemberAction } =
      await import("./actions");

    await addTenantMemberAction(
      null,
      formData({
        member_email: "editor@example.com",
        member_role: "tenant_editor",
        tenant_id: "01a0deb5-0000-7000-8000-000000000002",
      })
    );
    await removeTenantMemberAction(
      null,
      formData({
        member_user_id: "01a0deb5-0000-7000-8000-000000000003",
        tenant_id: "01a0deb5-0000-7000-8000-000000000002",
      })
    );

    const expected = [
      "platform:users",
      "platform:dashboard",
      "platform:audit-logs",
    ];

    expect(clearedTags()).toEqual([...expected, ...expected]);
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });

  it("changing a member's role re-renders the screen and clears the audit log", async () => {
    mockUpdatePlatformTenantMemberRole.mockResolvedValueOnce({ ok: true });

    const { updateTenantMemberRoleAction } = await import("./actions");

    await updateTenantMemberRoleAction(
      null,
      formData({
        member_role: "tenant_admin",
        member_user_id: "01a0deb5-0000-7000-8000-000000000003",
        tenant_id: "01a0deb5-0000-7000-8000-000000000002",
      })
    );

    expect(mockUpdatePlatformTenantMemberRole).toHaveBeenCalledWith(
      "01a0deb5-0000-7000-8000-000000000002",
      "01a0deb5-0000-7000-8000-000000000003",
      "tenant_admin",
      expect.any(String)
    );
    expect(clearedTags()).toEqual(["platform:audit-logs"]);
    expect(mockRefresh).toHaveBeenCalledOnce();
  });

  it("inviting an admin also clears the end users and the dashboard, since an existing account is granted the role at once", async () => {
    mockCreatePlatformTenantAdminInvitation.mockResolvedValueOnce({
      ok: true,
      roleGrantedImmediately: true,
    });

    const { createTenantAdminInvitationAction } = await import("./actions");

    await createTenantAdminInvitationAction(
      null,
      formData({
        invite_email: "admin@example.com",
        tenant_id: "01a0deb5-0000-7000-8000-000000000002",
      })
    );

    expect(clearedTags()).toEqual([
      "platform:users",
      "platform:dashboard",
      "platform:audit-logs",
    ]);
    expect(mockRefresh).toHaveBeenCalledOnce();
  });

  it("resending or canceling an invitation re-renders the screen and clears the audit log", async () => {
    mockResendPlatformTenantAdminInvitation.mockResolvedValueOnce({ ok: true });
    mockCancelPlatformTenantAdminInvitation.mockResolvedValueOnce({ ok: true });

    const {
      cancelTenantAdminInvitationAction,
      resendTenantAdminInvitationAction,
    } = await import("./actions");

    const invitation = {
      invitation_id: "01a0deb5-0000-7000-8000-000000000004",
      tenant_id: "01a0deb5-0000-7000-8000-000000000002",
    };

    await resendTenantAdminInvitationAction(null, formData(invitation));
    await cancelTenantAdminInvitationAction(null, formData(invitation));

    expect(clearedTags()).toEqual([
      "platform:audit-logs",
      "platform:audit-logs",
    ]);
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });

  it("re-renders the invitations when a resend is refused, so an accepted one stops offering it", async () => {
    const refusal = { message: "This invitation cannot be resent.", ok: false };
    mockResendPlatformTenantAdminInvitation.mockResolvedValueOnce(refusal);

    const { resendTenantAdminInvitationAction } = await import("./actions");

    await expect(
      resendTenantAdminInvitationAction(
        null,
        formData({
          invitation_id: "01a0deb5-0000-7000-8000-000000000004",
          tenant_id: "01a0deb5-0000-7000-8000-000000000002",
        })
      )
    ).resolves.toEqual(refusal);
    expect(mockRefresh).toHaveBeenCalledOnce();
  });

  it("clears nothing for a submission that fails validation", async () => {
    const { suspendTenantAction } = await import("./actions");

    const result = await suspendTenantAction(
      null,
      formData({ tenant_id: "  " })
    );

    expect(result?.ok).toBe(false);
    expect(mockSuspendPlatformTenant).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("sends no request for a tenant or member ID that is not a UUID", async () => {
    const { removeTenantMemberAction, suspendTenantAction } =
      await import("./actions");

    await suspendTenantAction(null, formData({ tenant_id: "SeedTNNTAAA1" }));
    await removeTenantMemberAction(
      null,
      formData({
        member_user_id: "SeedUSERAAA1",
        tenant_id: "01a0deb5-0000-7000-8000-000000000002",
      })
    );

    expect(mockSuspendPlatformTenant).not.toHaveBeenCalled();
    expect(mockRemovePlatformTenantMember).not.toHaveBeenCalled();
  });

  describe("the same-origin check", () => {
    const tenantId = "01a0deb5-0000-7000-8000-000000000002";

    const member = {
      member_user_id: "01a0deb5-0000-7000-8000-000000000003",
      tenant_id: tenantId,
    };

    const invitation = {
      invitation_id: "01a0deb5-0000-7000-8000-000000000004",
      tenant_id: tenantId,
    };

    it.each([
      {
        action: "suspendTenantAction",
        run: async (actions: typeof import("./actions")) =>
          await actions.suspendTenantAction(
            null,
            formData({ tenant_id: tenantId })
          ),
      },
      {
        action: "resumeTenantAction",
        run: async (actions: typeof import("./actions")) =>
          await actions.resumeTenantAction(
            null,
            formData({ tenant_id: tenantId })
          ),
      },
      {
        action: "deleteTenantAction",
        run: async (actions: typeof import("./actions")) =>
          await actions.deleteTenantAction(
            null,
            formData({
              tenant_id: tenantId,
              tenant_name_confirmation: "Blue Maple",
            })
          ),
      },
      {
        action: "updateTenantNameAction",
        run: async (actions: typeof import("./actions")) =>
          await actions.updateTenantNameAction(
            null,
            formData({ tenant_id: tenantId, tenant_name: "Renamed Tenant" })
          ),
      },
      {
        action: "updateTenantDomainAction",
        run: async (actions: typeof import("./actions")) =>
          await actions.updateTenantDomainAction(
            null,
            formData({
              tenant_domain: "renamed.example.com",
              tenant_id: tenantId,
            })
          ),
      },
      {
        action: "addTenantMemberAction",
        run: async (actions: typeof import("./actions")) =>
          await actions.addTenantMemberAction(
            null,
            formData({
              member_email: "editor@example.com",
              member_role: "tenant_editor",
              tenant_id: tenantId,
            })
          ),
      },
      {
        action: "updateTenantMemberRoleAction",
        run: async (actions: typeof import("./actions")) =>
          await actions.updateTenantMemberRoleAction(
            null,
            formData({ ...member, member_role: "tenant_admin" })
          ),
      },
      {
        action: "removeTenantMemberAction",
        run: async (actions: typeof import("./actions")) =>
          await actions.removeTenantMemberAction(null, formData(member)),
      },
      {
        action: "createTenantAdminInvitationAction",
        run: async (actions: typeof import("./actions")) =>
          await actions.createTenantAdminInvitationAction(
            null,
            formData({ invite_email: "admin@example.com", tenant_id: tenantId })
          ),
      },
      {
        action: "resendTenantAdminInvitationAction",
        run: async (actions: typeof import("./actions")) =>
          await actions.resendTenantAdminInvitationAction(
            null,
            formData(invitation)
          ),
      },
      {
        action: "cancelTenantAdminInvitationAction",
        run: async (actions: typeof import("./actions")) =>
          await actions.cancelTenantAdminInvitationAction(
            null,
            formData(invitation)
          ),
      },
    ])(
      "$action refuses a cross-origin submission before changing the tenant",
      async ({ run }) => {
        mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

        await expect(run(await import("./actions"))).rejects.toThrow(
          "forbidden"
        );

        for (const rpc of [
          mockSuspendPlatformTenant,
          mockResumePlatformTenant,
          mockDeletePlatformTenant,
          mockUpdatePlatformTenant,
          mockAddPlatformTenantMember,
          mockUpdatePlatformTenantMemberRole,
          mockRemovePlatformTenantMember,
          mockCreatePlatformTenantAdminInvitation,
          mockResendPlatformTenantAdminInvitation,
          mockCancelPlatformTenantAdminInvitation,
        ]) {
          expect(rpc).not.toHaveBeenCalled();
        }

        expect(mockUpdateTag).not.toHaveBeenCalled();
      }
    );
  });
});
