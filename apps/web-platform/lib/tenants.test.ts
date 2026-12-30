import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import type { PlatformApiClient } from "@publira/api-client/platform/client";
import type { Tenant } from "@publira/api-client/platform/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import {
  addPlatformTenantMember,
  cancelPlatformTenantAdminInvitation,
  createPlatformTenantAdminInvitation,
  createPlatformTenant,
  deletePlatformTenant,
  getPlatformTenant,
  getPlatformTenantForCookieLocale,
  listPlatformTenantAdminInvitations,
  listPlatformTenantMembers,
  listPlatformTenants,
  platformTenantsCacheTag,
  resendPlatformTenantAdminInvitation,
  removePlatformTenantMember,
  resumePlatformTenant,
  suspendPlatformTenant,
  updatePlatformTenant,
  updatePlatformTenantMemberRole,
} from "./tenants";

// The RPCs that ask for a re-authentication carry the session alone here: the
// step-up token beside it is read from a cookie these tests do not set.
vi.mock("./step-up", () => ({
  stepUpCallOptions: (sessionId: string) =>
    Promise.resolve({ headers: { Authorization: `Bearer ${sessionId}` } }),
}));

const tenantId = "01a0deb5-0000-7000-8000-000000000002";

type ListTenantsMethod = PlatformApiClient["tenants"]["listTenants"];

type ListTenantsResponse = Awaited<ReturnType<ListTenantsMethod>>;

const createListTenantsResponse = ({
  nextToken = "",
  previousToken = "",
  tenants = [],
}: {
  nextToken?: string;
  previousToken?: string;
  tenants?: (Omit<Tenant, "$typeName" | "timezone"> & {
    timezone?: string;
  })[];
}): ListTenantsResponse => ({
  nextToken,
  previousToken,
  $typeName: "publira.platform.v1.ListTenantsResponse",
  tenants: tenants.map(({ timezone = "", ...tenant }) => ({
    $typeName: "publira.platform.v1.Tenant",
    timezone,
    ...tenant,
  })),
});

const {
  mockAddTenantMember,
  mockBuildSessionHeaders,
  mockCacheLife,
  mockCacheTag,
  mockCreateTenant,
  mockCreateTenantAdminInvitation,
  mockDeleteTenant,
  mockGetLocale,
  mockGetPlatformLocale,
  mockGetTenant,
  mockListTenantAdminInvitations,
  mockListTenantMembers,
  mockListTenants,
  mockListOperators,
  mockListUsers,
  mockRemoveTenantMember,
  mockResolveSessionId,
  mockResumeTenant,
  mockResendTenantAdminInvitation,
  mockSuspendTenant,
  mockUpdateTenant,
  mockUpdateTenantMemberRole,
  mockCancelTenantAdminInvitation,
  mockVerifyPlatformSession,
} = vi.hoisted(() => ({
  mockAddTenantMember: vi.fn(),
  mockBuildSessionHeaders: vi.fn(),
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCancelTenantAdminInvitation: vi.fn(),
  mockCreateTenant: vi.fn(),
  mockCreateTenantAdminInvitation: vi.fn(),
  mockDeleteTenant: vi.fn(),
  mockGetLocale: vi.fn(),
  mockGetPlatformLocale: vi.fn(),
  mockGetTenant: vi.fn(),
  mockListOperators: vi.fn(),
  mockListTenantAdminInvitations: vi.fn(),
  mockListTenantMembers: vi.fn(),
  mockListTenants: vi.fn<ListTenantsMethod>(),
  mockListUsers: vi.fn(),
  mockRemoveTenantMember: vi.fn(),
  mockResendTenantAdminInvitation: vi.fn(),
  mockResolveSessionId: vi.fn(),
  mockResumeTenant: vi.fn(),
  mockSuspendTenant: vi.fn(),
  mockUpdateTenant: vi.fn(),
  mockUpdateTenantMemberRole: vi.fn(),
  mockVerifyPlatformSession: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./auth-session", () => ({
  verifyPlatformSession: mockVerifyPlatformSession,
}));

vi.mock("./locale", () => ({
  getLocale: mockGetLocale,
  getPlatformLocale: mockGetPlatformLocale,
}));

vi.mock("./api-client", () => ({
  SHARED_READ_CACHE_LIFE: "minutes",
  apiClient: {
    operators: {
      listOperators: mockListOperators,
    },
    tenants: {
      addTenantMember: mockAddTenantMember,
      cancelTenantAdminInvitation: mockCancelTenantAdminInvitation,
      createTenant: mockCreateTenant,
      createTenantAdminInvitation: mockCreateTenantAdminInvitation,
      deleteTenant: mockDeleteTenant,
      getTenant: mockGetTenant,
      listTenantAdminInvitations: mockListTenantAdminInvitations,
      listTenantMembers: mockListTenantMembers,
      listTenants: mockListTenants,
      removeTenantMember: mockRemoveTenantMember,
      resendTenantAdminInvitation: mockResendTenantAdminInvitation,
      resumeTenant: mockResumeTenant,
      suspendTenant: mockSuspendTenant,
      updateTenant: mockUpdateTenant,
      updateTenantMemberRole: mockUpdateTenantMemberRole,
    },
    users: {
      listEndUsers: mockListUsers,
    },
  },
  buildSessionHeaders: mockBuildSessionHeaders,
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveSessionId,
}));

const serviceHeaders = { headers: { Authorization: "Bearer service-token" } };

beforeEach(() => {
  mockResolveSessionId.mockResolvedValue("sess_abc");
  mockBuildSessionHeaders.mockImplementation((sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }));
  mockGetLocale.mockResolvedValue("en");
  mockGetPlatformLocale.mockResolvedValue("en");
  mockVerifyPlatformSession.mockResolvedValue({
    name: "Admin",
    publicId: "usr_1",
    role: "platform_super_admin",
  });
});

describe("listPlatformTenants", () => {
  it("returns tenant lists", async () => {
    mockListTenants.mockResolvedValueOnce(
      createListTenantsResponse({
        nextToken: "next-page",
        previousToken: "",
        tenants: [
          {
            adminDomain: "admin.example.com",
            createdAt: "2026-03-01 10:00",
            domain: "example.com",
            id: "01a0deb5-0000-7000-8000-000000000001",
            imageDomain: "",
            name: "Test Publishing",
            publicId: "tenant_test",
            status: "active",
          },
        ],
      })
    );

    await expect(listPlatformTenants()).resolves.toEqual({
      nextToken: "next-page",
      ok: true,
      previousToken: "",
      tenants: [
        {
          adminDomain: "admin.example.com",
          createdAt: "2026-03-01 10:00",
          domain: "example.com",
          imageDomain: "",
          name: "Test Publishing",
          publicId: "tenant_test",
          status: "active",
        },
      ],
    });

    expect(mockListTenants).toHaveBeenCalledWith(
      { limit: 20, name: "", status: "", token: "" },
      serviceHeaders
    );
  });

  it("passes pagination arguments and filters to the API", async () => {
    mockListTenants.mockResolvedValueOnce(
      createListTenantsResponse({
        nextToken: "",
        previousToken: "previous-page",
        tenants: [],
      })
    );

    await expect(
      listPlatformTenants({
        limit: 50,
        name: "Test",
        status: "active",
        token: "current-page",
      })
    ).resolves.toEqual({
      nextToken: "",
      ok: true,
      previousToken: "previous-page",
      tenants: [],
    });

    expect(mockListTenants).toHaveBeenCalledWith(
      {
        limit: 50,
        name: "Test",
        status: "active",
        token: "current-page",
      },
      serviceHeaders
    );
  });

  it("leaves the API uncalled when the session is rejected", async () => {
    mockVerifyPlatformSession.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT:/login")
    );

    await expect(listPlatformTenants()).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockListTenants).not.toHaveBeenCalled();
  });

  it("returns a shared message for unavailable errors", async () => {
    mockListTenants.mockRejectedValueOnce(
      new ConnectError("upstream down", Code.Unavailable)
    );

    await expect(listPlatformTenants()).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      nextToken: "",
      ok: false,
      previousToken: "",
      tenants: [],
    });
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListTenants.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(listPlatformTenants()).rejects.toThrow(
      "Could not load tenants. Please try again later."
    );
    expect(mockCacheLife).toHaveBeenLastCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("createPlatformTenant", () => {
  it("calls the API with the payload and Authorization header", async () => {
    mockCreateTenant.mockResolvedValueOnce({
      tenant: { publicId: "TENANT000001" },
    });

    await expect(
      createPlatformTenant({
        defaultLocale: "ja",
        domain: "example.com",
        initialAdminEmails: ["owner@example.com", ""],
        locale: "en",
        name: "New Publishing",
        supportedLocales: ["ja", "en"],
      })
    ).resolves.toEqual({ ok: true, publicId: "TENANT000001" });

    expect(mockCreateTenant).toHaveBeenCalledWith(
      {
        adminDomain: "",
        defaultLocale: "ja",
        domain: "example.com",
        imageDomain: "",
        initialAdminEmails: ["owner@example.com"],
        name: "New Publishing",
        supportedLocales: ["ja", "en"],
      },
      {
        headers: {
          Authorization: "Bearer sess_abc",
        },
      }
    );
  });

  it("returns a failure without calling the API when sessionId cannot be resolved", async () => {
    mockResolveSessionId.mockResolvedValueOnce("");

    await expect(
      createPlatformTenant({
        defaultLocale: "ja",
        domain: "example.com",
        locale: "en",
        name: "n",
        supportedLocales: ["ja", "en"],
      })
    ).resolves.toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });

    expect(mockCreateTenant).not.toHaveBeenCalled();
  });

  it.each([
    {
      reason: "domain already exists",
      title: "domain conflicts without details",
    },
    {
      reason: "admin_domain already exists",
      title: "admin domain conflicts without details",
    },
    {
      reason: "duplicate key",
      title: "conflicts that name neither domain",
    },
  ])("uses a generic message for $title", async ({ reason }) => {
    mockCreateTenant.mockRejectedValueOnce(
      new ConnectError(reason, Code.AlreadyExists)
    );

    await expect(
      createPlatformTenant({
        defaultLocale: "ja",
        domain: "example.com",
        locale: "en",
        name: "n",
        supportedLocales: ["ja", "en"],
      })
    ).resolves.toEqual({
      message: "Cannot create because this data already exists.",
      ok: false,
    });
  });

  it("shows a domain field violation as a public domain conflict", async () => {
    mockCreateTenant.mockRejectedValueOnce(
      new ConnectError("duplicate key", Code.AlreadyExists, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "domain" }] },
        },
      ])
    );

    await expect(
      createPlatformTenant({
        defaultLocale: "ja",
        domain: "example.com",
        locale: "en",
        name: "n",
        supportedLocales: ["ja", "en"],
      })
    ).resolves.toEqual({
      message: "This domain is already in use.",
      ok: false,
    });
  });

  it("words the domain conflict in the requested locale, so locale=ja is Japanese", async () => {
    mockCreateTenant.mockRejectedValueOnce(
      new ConnectError("duplicate key", Code.AlreadyExists, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "domain" }] },
        },
      ])
    );

    await expect(
      createPlatformTenant({
        defaultLocale: "ja",
        domain: "example.com",
        locale: "ja",
        name: "n",
        supportedLocales: ["ja", "en"],
      })
    ).resolves.toEqual({
      message: "ドメインが既に使用されています。",
      ok: false,
    });
  });

  it("shows an admin_domain field violation as an admin domain conflict", async () => {
    mockCreateTenant.mockRejectedValueOnce(
      new ConnectError("duplicate key", Code.AlreadyExists, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "admin_domain" }] },
        },
      ])
    );

    await expect(
      createPlatformTenant({
        defaultLocale: "ja",
        domain: "example.com",
        locale: "en",
        name: "n",
        supportedLocales: ["ja", "en"],
      })
    ).resolves.toEqual({
      message: "This admin domain is already in use.",
      ok: false,
    });
  });

  it("shows an image_domain field violation as an image host conflict", async () => {
    mockCreateTenant.mockRejectedValueOnce(
      new ConnectError("duplicate key", Code.AlreadyExists, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "image_domain" }] },
        },
      ])
    );

    await expect(
      createPlatformTenant({
        defaultLocale: "ja",
        domain: "example.com",
        imageDomain: " images.example.net ",
        locale: "en",
        name: "n",
        supportedLocales: ["ja", "en"],
      })
    ).resolves.toEqual({
      message: "This image host is already in use.",
      ok: false,
    });
    expect(mockCreateTenant).toHaveBeenCalledWith(
      expect.objectContaining({ imageDomain: "images.example.net" }),
      expect.anything()
    );
  });

  it("converts input errors to validation errors", async () => {
    mockCreateTenant.mockRejectedValueOnce(
      new ConnectError("invalid initial_admin_emails", Code.InvalidArgument)
    );

    await expect(
      createPlatformTenant({
        defaultLocale: "ja",
        domain: "example.com",
        locale: "en",
        name: "n",
        supportedLocales: ["ja", "en"],
      })
    ).resolves.toEqual({
      message: "The submitted values are invalid. Check them and try again.",
      ok: false,
    });
  });

  it("fetches and formats tenant details", async () => {
    mockGetTenant.mockResolvedValueOnce({
      tenant: {
        adminDomain: "admin.example.com",
        createdAt: "2026-03-01T10:00:00Z",
        domain: "example.com",
        id: tenantId,
        imageDomain: "images.example.net",
        name: "Blue Maple Press",
        publicId: "tenant_bluemaple",
        status: "active",
      },
    });

    await expect(getPlatformTenant("tenant_bluemaple")).resolves.toEqual({
      ok: true,
      tenant: {
        adminDomain: "admin.example.com",
        createdAt: "2026-03-01T10:00:00Z",
        domain: "example.com",
        id: tenantId,
        imageDomain: "images.example.net",
        name: "Blue Maple Press",
        publicId: "tenant_bluemaple",
        status: "active",
      },
    });

    expect(mockGetTenant).toHaveBeenCalledWith(
      { publicId: "tenant_bluemaple" },
      serviceHeaders
    );
  });

  it("returns tenant: null rather than a failure for a missing tenant", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("tenant not found", Code.NotFound)
    );

    await expect(getPlatformTenant("tenant_missing")).resolves.toEqual({
      ok: true,
      tenant: null,
    });
  });

  it("distinguishes loading failures from tenant: null", async () => {
    // The page turns `tenant: null` into notFound(); an outage must not take
    // that branch, or an existing tenant reads as deleted.
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream down", Code.Unavailable)
    );

    await expect(getPlatformTenant("tenant_bluemaple")).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });

  it("words a Route Handler's failure in the cookie locale", async () => {
    mockGetLocale.mockResolvedValue("en");
    mockGetPlatformLocale.mockResolvedValue("ja");
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream down", Code.Unavailable)
    );

    await expect(
      getPlatformTenantForCookieLocale("tenant_bluemaple")
    ).resolves.toEqual({
      message:
        "サーバーに接続できませんでした。時間をおいて再試行してください。",
      ok: false,
    });
  });

  it("leaves GetTenant uncalled when the session is rejected", async () => {
    mockVerifyPlatformSession.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT:/login")
    );

    await expect(getPlatformTenant("tenant_bluemaple")).rejects.toThrow(
      /NEXT_REDIRECT/u
    );
    expect(mockGetTenant).not.toHaveBeenCalled();
  });

  it("fetches tenant members", async () => {
    mockListTenantMembers.mockResolvedValueOnce({
      members: [
        {
          createdAt: "2026-03-02T00:00:00Z",
          email: "owner@example.com",
          name: "Owner",
          role: "tenant_admin",
          status: "active",
          userId: "01a0deb5-0000-7000-8000-000000000003",
        },
      ],
    });

    await expect(listPlatformTenantMembers({ tenantId })).resolves.toEqual({
      members: [
        {
          createdAt: "2026-03-02T00:00:00Z",
          email: "owner@example.com",
          name: "Owner",
          role: "tenant_admin",
          status: "active",
          userId: "01a0deb5-0000-7000-8000-000000000003",
        },
      ],
      nextToken: "",
      ok: true,
      previousToken: "",
    });

    expect(mockListTenantMembers).toHaveBeenCalledWith(
      { tenantId, limit: 20, token: "" },
      serviceHeaders
    );
  });

  it("leaves ListTenantMembers uncalled when the session is rejected", async () => {
    mockVerifyPlatformSession.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT:/login")
    );

    await expect(listPlatformTenantMembers({ tenantId })).rejects.toThrow(
      /NEXT_REDIRECT/u
    );
    expect(mockListTenantMembers).not.toHaveBeenCalled();
  });

  it("calls the suspend or resume API as appropriate", async () => {
    mockSuspendTenant.mockResolvedValueOnce({});
    mockResumeTenant.mockResolvedValueOnce({});

    await expect(suspendPlatformTenant(tenantId, "en")).resolves.toEqual({
      ok: true,
    });
    await expect(resumePlatformTenant(tenantId, "en")).resolves.toEqual({
      ok: true,
    });

    expect(mockSuspendTenant).toHaveBeenCalledWith(
      { tenantId },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
    expect(mockResumeTenant).toHaveBeenCalledWith(
      { tenantId },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
  });

  const statusChanges = [
    {
      change: suspendPlatformTenant,
      name: "suspendPlatformTenant",
      rpc: mockSuspendTenant,
    },
    {
      change: resumePlatformTenant,
      name: "resumePlatformTenant",
      rpc: mockResumeTenant,
    },
  ];

  it.each(statusChanges)(
    "$name sends nothing without a session",
    async ({ change, rpc }) => {
      mockResolveSessionId.mockResolvedValueOnce(null);

      await expect(change(tenantId, "en")).resolves.toEqual({
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      });
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it.each(statusChanges)(
    "$name says a missing tenant is missing",
    async ({ change, rpc }) => {
      rpc.mockRejectedValueOnce(
        new ConnectError("tenant not found", Code.NotFound)
      );

      await expect(change(tenantId, "en")).resolves.toEqual({
        message: "This tenant could not be found. Open the tenant list.",
        ok: false,
      });
    }
  );

  it("says the suspension failed for a precondition it has no wording for", async () => {
    mockSuspendTenant.mockRejectedValueOnce(
      new ConnectError("precondition failed", Code.FailedPrecondition)
    );

    await expect(suspendPlatformTenant(tenantId, "en")).resolves.toEqual({
      message: "Could not suspend the tenant. Please try again later.",
      ok: false,
    });
  });

  it("says a tenant being deleted cannot be resumed", async () => {
    mockResumeTenant.mockRejectedValueOnce(
      new ConnectError("tenant is being deleted", Code.FailedPrecondition)
    );

    await expect(resumePlatformTenant(tenantId, "en")).resolves.toEqual({
      message: "This tenant is being deleted, so it cannot be resumed.",
      ok: false,
    });
  });

  it("answers a suspension the API refuses with the reason it gave", async () => {
    mockSuspendTenant.mockRejectedValueOnce(
      new ConnectError("forbidden", Code.PermissionDenied)
    );

    await expect(suspendPlatformTenant(tenantId, "en")).resolves.toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });

  it("adds a member by email to the tenant named by its internal ID", async () => {
    mockAddTenantMember.mockResolvedValueOnce({});

    await expect(
      addPlatformTenantMember({
        email: "member@example.com",
        locale: "en",
        role: "tenant_admin",
        tenantId,
      })
    ).resolves.toEqual({ ok: true });

    expect(mockAddTenantMember).toHaveBeenCalledWith(
      {
        email: "member@example.com",
        role: "tenant_admin",
        tenantId,
      },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
  });

  it("normalizes email to lowercase when adding a member", async () => {
    mockAddTenantMember.mockResolvedValueOnce({});

    await expect(
      addPlatformTenantMember({
        email: "Member@Example.COM",
        locale: "en",
        role: "tenant_admin",
        tenantId,
      })
    ).resolves.toEqual({ ok: true });

    expect(mockAddTenantMember).toHaveBeenCalledWith(
      {
        email: "member@example.com",
        role: "tenant_admin",
        tenantId,
      },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
  });

  it("names the tenant and the member by their internal IDs", async () => {
    const userId = "01a0deb5-0000-7000-8000-000000000003";
    mockUpdateTenantMemberRole.mockResolvedValueOnce({});
    mockRemoveTenantMember.mockResolvedValueOnce({});

    await expect(
      updatePlatformTenantMemberRole(tenantId, userId, "tenant_auditor", "en")
    ).resolves.toEqual({ ok: true });
    await expect(
      removePlatformTenantMember(tenantId, userId, "en")
    ).resolves.toEqual({ ok: true });

    expect(mockUpdateTenantMemberRole).toHaveBeenCalledWith(
      { role: "tenant_auditor", tenantId, userId },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
    expect(mockRemoveTenantMember).toHaveBeenCalledWith(
      { tenantId, userId },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
  });

  it("sends only the fields the change carries", async () => {
    mockUpdateTenant.mockResolvedValueOnce({}).mockResolvedValueOnce({});

    await expect(
      updatePlatformTenant(tenantId, { name: " Blue Maple " }, "en")
    ).resolves.toEqual({ ok: true });
    await expect(
      updatePlatformTenant(
        tenantId,
        { adminDomain: "", domain: "example.com", imageDomain: " " },
        "en"
      )
    ).resolves.toEqual({ ok: true });

    expect(mockUpdateTenant.mock.calls).toEqual([
      [
        { name: "Blue Maple", tenantId },
        { headers: { Authorization: "Bearer sess_abc" } },
      ],
      [
        { adminDomain: "", domain: "example.com", imageDomain: "", tenantId },
        { headers: { Authorization: "Bearer sess_abc" } },
      ],
    ]);
  });

  it("returns a not-found error when the user is not in the tenant", async () => {
    mockAddTenantMember.mockRejectedValueOnce(
      new ConnectError("member not found", Code.NotFound)
    );

    await expect(
      addPlatformTenantMember({
        email: "member@example.com",
        locale: "en",
        role: "tenant_admin",
        tenantId,
      })
    ).resolves.toEqual({
      message: "No user was found with that email address.",
      ok: false,
    });
  });

  it.each([
    [
      RPC_ERROR_REASON.accountUnconfirmed,
      "This account's email address or password has not been proven to be its owner's, so it cannot be given a role directly. An account that signed up with a password it has not reset since is one. Invite the address instead.",
    ],
    [
      RPC_ERROR_REASON.accountSuspended,
      "This account is suspended, so it cannot be given a role.",
    ],
    ["SOME_OTHER_REASON", "Could not add the member. Please try again later."],
  ])("explains a refusal with the reason %s", async (reason, message) => {
    mockAddTenantMember.mockRejectedValueOnce(
      new ConnectError("refused", Code.FailedPrecondition, undefined, [
        { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
      ])
    );

    await expect(
      addPlatformTenantMember({
        email: "member@example.com",
        locale: "en",
        role: "tenant_admin",
        tenantId,
      })
    ).resolves.toEqual({ message, ok: false });
  });
});

describe("deletePlatformTenant", () => {
  it("sends the name exactly as it was typed", async () => {
    mockDeleteTenant.mockResolvedValueOnce({});

    await expect(
      deletePlatformTenant(tenantId, " Blue Maple ", "en")
    ).resolves.toEqual({ ok: true });

    expect(mockDeleteTenant).toHaveBeenCalledWith(
      { name: " Blue Maple ", tenantId },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
  });

  it("says the name does not match when the server refuses the name", async () => {
    mockDeleteTenant.mockRejectedValueOnce(
      new ConnectError("name does not match", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "name" }] },
        },
      ])
    );

    await expect(deletePlatformTenant(tenantId, "Blue", "en")).resolves.toEqual(
      {
        message:
          "The name does not match the tenant's name. Type it exactly as it is shown.",
        ok: false,
      }
    );
  });

  it("asks for the tenant to be suspended first when it is active", async () => {
    mockDeleteTenant.mockRejectedValueOnce(
      new ConnectError(
        "tenant is not suspended",
        Code.FailedPrecondition,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: {
              domain: "publira",
              reason: RPC_ERROR_REASON.tenantNotSuspended,
            },
          },
        ]
      )
    );

    await expect(
      deletePlatformTenant(tenantId, "Blue Maple", "en")
    ).resolves.toEqual({
      message: "Only a suspended tenant can be deleted. Suspend it first.",
      ok: false,
    });
  });

  it("sends nothing without a session", async () => {
    mockResolveSessionId.mockResolvedValueOnce(null);

    await expect(
      deletePlatformTenant(tenantId, "Blue Maple", "en")
    ).resolves.toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
    expect(mockDeleteTenant).not.toHaveBeenCalled();
  });
});

describe("tenant admin invitations", () => {
  it("fetches invitations with the role each one grants", async () => {
    mockListTenantAdminInvitations.mockResolvedValueOnce({
      invitations: [
        {
          acceptedAt: "",
          canceledAt: "",
          createdAt: "2026-03-30T00:00:00Z",
          email: "editor@example.com",
          expiresAt: "2026-03-31T00:00:00Z",
          id: "inv_001",
          role: "tenant_editor",
          status: "pending",
        },
      ],
      nextToken: "next-page",
      previousToken: "",
    });

    await expect(
      listPlatformTenantAdminInvitations({ tenantId })
    ).resolves.toEqual({
      invitations: [
        {
          acceptedAt: "",
          canceledAt: "",
          createdAt: "2026-03-30T00:00:00Z",
          email: "editor@example.com",
          expiresAt: "2026-03-31T00:00:00Z",
          id: "inv_001",
          role: "tenant_editor",
          status: "pending",
        },
      ],
      nextToken: "next-page",
      ok: true,
      previousToken: "",
    });

    expect(mockListTenantAdminInvitations).toHaveBeenCalledWith(
      {
        tenantId,
        limit: 20,
        token: "",
      },
      serviceHeaders
    );
  });

  it("passes pagination arguments to the API", async () => {
    mockListTenantAdminInvitations.mockResolvedValueOnce({
      invitations: [],
      nextToken: "",
      previousToken: "previous-page",
    });

    await expect(
      listPlatformTenantAdminInvitations({
        tenantId,
        limit: 50,
        token: "current-page",
      })
    ).resolves.toEqual({
      invitations: [],
      nextToken: "",
      ok: true,
      previousToken: "previous-page",
    });

    expect(mockListTenantAdminInvitations).toHaveBeenCalledWith(
      {
        tenantId,
        limit: 50,
        token: "current-page",
      },
      serviceHeaders
    );
  });

  it("leaves the API uncalled when the session is rejected", async () => {
    mockVerifyPlatformSession.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT:/login")
    );

    await expect(
      listPlatformTenantAdminInvitations({ tenantId })
    ).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockListTenantAdminInvitations).not.toHaveBeenCalled();
  });

  it("returns a shared message for unavailable errors", async () => {
    mockListTenantAdminInvitations.mockRejectedValueOnce(
      new ConnectError("upstream down", Code.Unavailable)
    );

    await expect(
      listPlatformTenantAdminInvitations({ tenantId })
    ).resolves.toEqual({
      invitations: [],
      message: "Could not connect to the server. Please try again later.",
      nextToken: "",
      ok: false,
      previousToken: "",
    });
  });

  it("rethrows a failure it cannot classify", async () => {
    mockListTenantAdminInvitations.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(
      listPlatformTenantAdminInvitations({ tenantId })
    ).rejects.toThrow("boom");
  });

  it("creates an invitation for the address trimmed and in lowercase", async () => {
    mockCreateTenantAdminInvitation.mockResolvedValueOnce({
      invitation: {
        acceptedAt: "",
        canceledAt: "",
        createdAt: "2026-03-30T00:00:00Z",
        email: "admin@example.com",
        expiresAt: "2026-03-31T00:00:00Z",
        id: "inv_001",
        role: "tenant_admin",
        status: "pending",
      },
      roleGrantedImmediately: false,
    });

    await expect(
      createPlatformTenantAdminInvitation(
        ` ${tenantId} `,
        " Admin@Example.COM ",
        "ja"
      )
    ).resolves.toEqual({
      invitation: {
        acceptedAt: "",
        canceledAt: "",
        createdAt: "2026-03-30T00:00:00Z",
        email: "admin@example.com",
        expiresAt: "2026-03-31T00:00:00Z",
        id: "inv_001",
        role: "tenant_admin",
        status: "pending",
      },
      ok: true,
      roleGrantedImmediately: false,
    });

    expect(mockCreateTenantAdminInvitation).toHaveBeenCalledExactlyOnceWith(
      { email: "admin@example.com", tenantId },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
  });

  it("resends the invitation its trimmed IDs name", async () => {
    mockResendTenantAdminInvitation.mockResolvedValueOnce({
      invitation: {
        acceptedAt: "",
        canceledAt: "",
        createdAt: "2026-03-30T00:00:00Z",
        email: "admin@example.com",
        expiresAt: "2026-03-31T00:00:00Z",
        id: "inv_001",
        role: "tenant_admin",
        status: "pending",
      },
    });

    await expect(
      resendPlatformTenantAdminInvitation(` ${tenantId} `, " inv_001 ", "ja")
    ).resolves.toEqual({
      invitation: {
        acceptedAt: "",
        canceledAt: "",
        createdAt: "2026-03-30T00:00:00Z",
        email: "admin@example.com",
        expiresAt: "2026-03-31T00:00:00Z",
        id: "inv_001",
        role: "tenant_admin",
        status: "pending",
      },
      ok: true,
    });

    expect(mockResendTenantAdminInvitation).toHaveBeenCalledExactlyOnceWith(
      { invitationId: "inv_001", tenantId },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
  });

  it("cancels the invitation its trimmed IDs name", async () => {
    mockCancelTenantAdminInvitation.mockResolvedValueOnce({
      invitation: {
        acceptedAt: "",
        canceledAt: "2026-03-30T01:00:00Z",
        createdAt: "2026-03-30T00:00:00Z",
        email: "admin@example.com",
        expiresAt: "2026-03-31T00:00:00Z",
        id: "inv_001",
        role: "tenant_admin",
        status: "canceled",
      },
    });

    await expect(
      cancelPlatformTenantAdminInvitation(` ${tenantId} `, " inv_001 ", "ja")
    ).resolves.toEqual({
      invitation: {
        acceptedAt: "",
        canceledAt: "2026-03-30T01:00:00Z",
        createdAt: "2026-03-30T00:00:00Z",
        email: "admin@example.com",
        expiresAt: "2026-03-31T00:00:00Z",
        id: "inv_001",
        role: "tenant_admin",
        status: "canceled",
      },
      ok: true,
    });

    expect(mockCancelTenantAdminInvitation).toHaveBeenCalledExactlyOnceWith(
      { invitationId: "inv_001", tenantId },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
  });

  const invitationWrites = [
    {
      name: "createPlatformTenantAdminInvitation",
      rpc: mockCreateTenantAdminInvitation,
      target: "admin@example.com",
      write: createPlatformTenantAdminInvitation,
    },
    {
      name: "resendPlatformTenantAdminInvitation",
      rpc: mockResendTenantAdminInvitation,
      target: "inv_001",
      write: resendPlatformTenantAdminInvitation,
    },
    {
      name: "cancelPlatformTenantAdminInvitation",
      rpc: mockCancelTenantAdminInvitation,
      target: "inv_001",
      write: cancelPlatformTenantAdminInvitation,
    },
  ];

  it.each(invitationWrites)(
    "$name sends nothing without a session",
    async ({ rpc, target, write }) => {
      mockResolveSessionId.mockResolvedValueOnce(null);

      await expect(write(tenantId, target, "en")).resolves.toEqual({
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      });
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it.each(invitationWrites)(
    "$name sends nothing when either value is blank",
    async ({ rpc, target, write }) => {
      const refusal = {
        message: "Fill in the required fields.",
        ok: false,
      };

      await expect(write("  ", target, "en")).resolves.toEqual(refusal);
      await expect(write(tenantId, "  ", "en")).resolves.toEqual(refusal);
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it.each([
    {
      code: Code.InvalidArgument,
      message: "Check the email address format.",
      name: "createPlatformTenantAdminInvitation",
      refusal: "an invalid email address",
      rpc: mockCreateTenantAdminInvitation,
      target: "admin@example",
      write: createPlatformTenantAdminInvitation,
    },
    {
      code: Code.NotFound,
      message: "This invitation could not be found. Open the invitation list.",
      name: "resendPlatformTenantAdminInvitation",
      refusal: "a missing invitation",
      rpc: mockResendTenantAdminInvitation,
      target: "inv_001",
      write: resendPlatformTenantAdminInvitation,
    },
    {
      code: Code.FailedPrecondition,
      message: "This invitation cannot be resent.",
      name: "resendPlatformTenantAdminInvitation",
      refusal: "an invitation already accepted or canceled",
      rpc: mockResendTenantAdminInvitation,
      target: "inv_001",
      write: resendPlatformTenantAdminInvitation,
    },
    {
      code: Code.NotFound,
      message: "This invitation could not be found. Open the invitation list.",
      name: "cancelPlatformTenantAdminInvitation",
      refusal: "a missing invitation",
      rpc: mockCancelTenantAdminInvitation,
      target: "inv_001",
      write: cancelPlatformTenantAdminInvitation,
    },
    {
      code: Code.FailedPrecondition,
      message: "This invitation cannot be canceled.",
      name: "cancelPlatformTenantAdminInvitation",
      refusal: "an invitation already accepted or canceled",
      rpc: mockCancelTenantAdminInvitation,
      target: "inv_001",
      write: cancelPlatformTenantAdminInvitation,
    },
  ])(
    "$name words the refusal of $refusal",
    async ({ code, message, rpc, target, write }) => {
      rpc.mockRejectedValueOnce(new ConnectError("refused", code));

      await expect(write(tenantId, target, "en")).resolves.toEqual({
        message,
        ok: false,
      });
    }
  );
});

describe("getPlatformTenant", () => {
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(getPlatformTenant("tenant_bluemaple")).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenLastCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("tenant cache tags", () => {
  it("files the tenant list under the tenants tag", async () => {
    mockListTenants.mockResolvedValueOnce(createListTenantsResponse({}));

    await listPlatformTenants();

    expect(mockCacheTag).toHaveBeenCalledWith(platformTenantsCacheTag);
    // Refreshed after a minute: `publiractl tenant` writes tenants straight
    // to Postgres, which clears no tag here.
    expect(mockCacheLife).toHaveBeenCalledWith("minutes");
  });

  it("files a tenant's detail under the tenants tag", async () => {
    mockGetTenant.mockResolvedValueOnce({
      tenant: { id: tenantId, publicId: "tenant_bluemaple" },
    });

    await getPlatformTenant("tenant_bluemaple");

    expect(mockCacheTag).toHaveBeenCalledWith("platform:tenants");
  });

  // An invitation is accepted in the tenant's own console, which clears no tag
  // here, so a cached page would keep offering to resend it.
  it("caches neither a tenant's members nor its invitations", async () => {
    mockListTenantMembers.mockResolvedValueOnce({ members: [] });
    mockListTenantAdminInvitations.mockResolvedValueOnce({ invitations: [] });

    await listPlatformTenantMembers({ tenantId });
    await listPlatformTenantAdminInvitations({ tenantId });

    expect(mockCacheTag).not.toHaveBeenCalled();
    expect(mockCacheLife).not.toHaveBeenCalled();
  });
});

describe("a failure no copy describes", () => {
  const calls: [
    name: string,
    rpc: Mock,
    call: () => Promise<{ ok: boolean }>,
  ][] = [
    [
      "addPlatformTenantMember",
      mockAddTenantMember,
      () =>
        addPlatformTenantMember({
          email: "editor@example.com",
          locale: "en",
          role: "tenant_editor",
          tenantId,
        }),
    ],
    [
      "cancelPlatformTenantAdminInvitation",
      mockCancelTenantAdminInvitation,
      () => cancelPlatformTenantAdminInvitation(tenantId, "inv_001", "en"),
    ],
    [
      "createPlatformTenant",
      mockCreateTenant,
      () =>
        createPlatformTenant({
          defaultLocale: "ja",
          domain: "example.com",
          locale: "en",
          name: "New Publishing",
          supportedLocales: ["ja", "en"],
        }),
    ],
    [
      "createPlatformTenantAdminInvitation",
      mockCreateTenantAdminInvitation,
      () =>
        createPlatformTenantAdminInvitation(
          tenantId,
          "admin@example.com",
          "en"
        ),
    ],
    [
      "deletePlatformTenant",
      mockDeleteTenant,
      () => deletePlatformTenant(tenantId, "Blue Maple", "en"),
    ],
    [
      "listPlatformTenantMembers",
      mockListTenantMembers,
      () => listPlatformTenantMembers({ tenantId }),
    ],
    [
      "removePlatformTenantMember",
      mockRemoveTenantMember,
      () => removePlatformTenantMember(tenantId, "usr_001", "en"),
    ],
    [
      "resendPlatformTenantAdminInvitation",
      mockResendTenantAdminInvitation,
      () => resendPlatformTenantAdminInvitation(tenantId, "inv_001", "en"),
    ],
    [
      "resumePlatformTenant",
      mockResumeTenant,
      () => resumePlatformTenant(tenantId, "en"),
    ],
    [
      "suspendPlatformTenant",
      mockSuspendTenant,
      () => suspendPlatformTenant(tenantId, "en"),
    ],
    [
      "updatePlatformTenant",
      mockUpdateTenant,
      () => updatePlatformTenant(tenantId, { name: "Blue Maple" }, "en"),
    ],
    [
      "updatePlatformTenantMemberRole",
      mockUpdateTenantMemberRole,
      () =>
        updatePlatformTenantMemberRole(
          tenantId,
          "usr_001",
          "tenant_editor",
          "en"
        ),
    ],
  ];

  it.each(calls)("%s rethrows it", async (_, rpc, call) => {
    const error = new ConnectError("boom", Code.Internal);
    rpc.mockRejectedValueOnce(error);

    await expect(call()).rejects.toBe(error);
  });
});
