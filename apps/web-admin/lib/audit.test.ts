import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockExportAuditLogs,
  mockGetAccessToken,
  mockGetReader,
  mockGetTenantDisplayTimeZone,
  mockListAuditLogs,
  mockListTenantUsers,
} = vi.hoisted(() => ({
  mockExportAuditLogs: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetReader: vi.fn(),
  mockGetTenantDisplayTimeZone: vi.fn(),
  mockListAuditLogs: vi.fn(),
  mockListTenantUsers: vi.fn(),
}));

vi.mock("./reader", () => ({
  getReader: mockGetReader,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./tenant-timezone", () => ({
  getTenantDisplayTimeZone: mockGetTenantDisplayTimeZone,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    audit: {
      exportAuditLogs: mockExportAuditLogs,
      listAuditLogs: mockListAuditLogs,
    },
    users: {
      listTenantUsers: mockListTenantUsers,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

describe("audit lib", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetTenantDisplayTimeZone.mockResolvedValue("UTC");
  });

  it("passes the shared token to the RPC and returns the tokens on both sides", async () => {
    mockListAuditLogs.mockResolvedValue({
      auditLogs: [
        {
          action: "series_created",
          actorApiKeyPrefix: "",
          actorName: "User One",
          actorRole: "editor",
          actorUserId: "018f0e6d-1000-7000-8000-000000000001",
          actorUserPublicId: "USER001",
          clientIp: "127.0.0.1",
          createdAt: "2026-08-10T12:00:00Z",
          outcome: "success",
          reason: "",
          targetId: "SERIES001",
          targetType: "series",
        },
        {
          action: "episode_created",
          actorApiKeyPrefix: "pbk_abcdefghijkl",
          actorName: "Editorial system",
          actorRole: "api_key",
          actorUserId: "",
          actorUserPublicId: "",
          clientIp: "",
          createdAt: "2026-08-10T12:01:00Z",
          outcome: "success",
          reason: "",
          targetId: "EPISODE001",
          targetType: "episode",
        },
      ],
      nextToken: "next-token",
      previousToken: "previous-token",
    });

    const { listAuditLogs } = await import("./audit");

    const result = await listAuditLogs("TENANT001", "en", {
      action: " series_created ",
      actorUserId: " 018f0e6d-1000-7000-8000-000000000001 ",
      limit: 10,
      token: " current-token ",
    });

    expect(mockListAuditLogs).toHaveBeenCalledWith(
      {
        action: "series_created",
        actorUserId: "018f0e6d-1000-7000-8000-000000000001",
        createdFrom: "",
        createdTo: "",
        limit: 10,
        tenant: { tenantId: "TENANT001" },
        token: "current-token",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      auditLogs: [
        {
          action: "series_created",
          actorApiKeyPrefix: "",
          actorName: "User One",
          actorRole: "editor",
          actorUserId: "018f0e6d-1000-7000-8000-000000000001",
          actorUserPublicId: "USER001",
          clientIp: "127.0.0.1",
          createdAt: "2026-08-10T12:00:00Z",
          outcome: "success",
          reason: "",
          targetId: "SERIES001",
          targetType: "series",
        },
        {
          action: "episode_created",
          actorApiKeyPrefix: "pbk_abcdefghijkl",
          actorName: "Editorial system",
          actorRole: "api_key",
          actorUserId: "",
          actorUserPublicId: "",
          clientIp: "",
          createdAt: "2026-08-10T12:01:00Z",
          outcome: "success",
          reason: "",
          targetId: "EPISODE001",
          targetType: "episode",
        },
      ],
      nextToken: "next-token",
      ok: true,
      previousToken: "previous-token",
    });
  });

  it("returns empty tokens when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue(null);

    const { listAuditLogs } = await import("./audit");
    const result = await listAuditLogs("TENANT001", "en", { token: "token" });

    expect(mockListAuditLogs).not.toHaveBeenCalled();
    expect(result).toEqual({
      auditLogs: [],
      message: "Your session is no longer valid. Please sign in again.",
      nextToken: "",
      ok: false,
      previousToken: "",
      requiresSignIn: true,
    });
  });

  it("reports a page token the API refuses", async () => {
    mockListAuditLogs.mockRejectedValue(
      new ConnectError("token is invalid", Code.InvalidArgument)
    );

    const { listAuditLogs } = await import("./audit");

    await expect(
      listAuditLogs("TENANT001", "en", { token: "page-2" })
    ).resolves.toMatchObject({ ok: false, rejectedToken: true });
    await expect(listAuditLogs("TENANT001", "en")).resolves.toMatchObject({
      ok: false,
      rejectedToken: false,
    });
  });

  it.each([
    {
      code: Code.Unauthenticated,
      name: "a session the API rejects",
      refusal: {
        message: "Your session is no longer valid. Please sign in again.",
        requiresSignIn: true,
      },
    },
    {
      code: Code.PermissionDenied,
      name: "a role the API refuses",
      refusal: {
        message:
          "You do not have permission to perform this action. Go back or use an account that does.",
        requiresSignIn: false,
      },
    },
  ])("answers no entries for $name", async ({ code, refusal }) => {
    mockListAuditLogs.mockRejectedValueOnce(new ConnectError("refused", code));

    const { listAuditLogs } = await import("./audit");

    await expect(
      listAuditLogs("TENANT001", "en", { token: "page-2" })
    ).resolves.toEqual({
      auditLogs: [],
      nextToken: "",
      ok: false,
      previousToken: "",
      rejectedToken: false,
      ...refusal,
    });
  });

  it("reads the day boundary of the date filter in the tenant time zone", async () => {
    mockGetTenantDisplayTimeZone.mockResolvedValue("America/Los_Angeles");
    mockListAuditLogs.mockResolvedValue({
      auditLogs: [],
      nextToken: "",
      previousToken: "",
    });

    const { listAuditLogs } = await import("./audit");
    await listAuditLogs("TENANT001", "en", {
      createdFrom: "2026-08-10",
      createdTo: "2026-08-10",
    });

    expect(mockGetTenantDisplayTimeZone).toHaveBeenCalledWith("TENANT001");
    expect(mockListAuditLogs).toHaveBeenCalledWith(
      {
        action: "",
        actorUserId: "",
        createdFrom: "2026-08-10T07:00:00Z",
        createdTo: "2026-08-11T06:59:59.999999999Z",
        limit: 20,
        tenant: { tenantId: "TENANT001" },
        token: "",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});

const ADMIN_ID = "018f0e6d-1000-7000-8000-000000000001";

const january = {
  action: "",
  actor: "",
  actorPublicId: "",
  end: "2026-01-31",
  start: "2026-01-01",
} as const;

describe("auditLogCsvPath", () => {
  it("spells out the period and only the filters that narrow the file", async () => {
    const { auditLogCsvPath, auditLogsHref } = await import("./audit");

    expect(auditLogCsvPath(january)).toBe(
      "/api/v1/audit-logs/csv?from=2026-01-01&to=2026-01-31"
    );
    expect(
      auditLogsHref({
        ...january,
        action: "label_created",
        actor: ADMIN_ID,
        actorPublicId: "ADMIN001",
      })
    ).toBe(
      `/audit-logs?action=label_created&actor=${ADMIN_ID}&actor_public_id=ADMIN001&from=2026-01-01&to=2026-01-31`
    );
  });
});

describe("exportAuditLogs", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("asks for the period and the filters, and answers the file byte for byte", async () => {
    const csv = new TextEncoder().encode("\uFEFFtime,actor_public_id\r\n");
    mockExportAuditLogs.mockResolvedValueOnce({ csv });

    const { exportAuditLogs } = await import("./audit");

    await expect(
      exportAuditLogs("TENANT001", {
        ...january,
        action: "label_created",
        actor: ADMIN_ID,
        actorPublicId: "ADMIN001",
      })
    ).resolves.toEqual({ csv, ok: true });
    expect(mockExportAuditLogs).toHaveBeenCalledWith(
      {
        action: "label_created",
        actorUserId: ADMIN_ID,
        endDate: "2026-01-31",
        startDate: "2026-01-01",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  // The API refuses a value that is not a key, where none would leave the
  // file unnarrowed.
  it("names an actor an older link gives by public ID by that value", async () => {
    const csv = new TextEncoder().encode("\uFEFFtime,actor_public_id\r\n");
    mockExportAuditLogs.mockResolvedValueOnce({ csv });

    const { exportAuditLogs } = await import("./audit");

    await exportAuditLogs("TENANT001", { ...january, actor: "ADMIN001" });

    expect(mockExportAuditLogs).toHaveBeenCalledWith(
      expect.objectContaining({ actorUserId: "ADMIN001" }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("answers signed out without a session, and asks the API nothing", async () => {
    mockGetAccessToken.mockResolvedValueOnce(undefined);

    const { exportAuditLogs } = await import("./audit");

    await expect(exportAuditLogs("TENANT001", january)).resolves.toEqual({
      ok: false,
      reason: "signedOut",
    });
    expect(mockExportAuditLogs).not.toHaveBeenCalled();
  });

  it("answers signed out for a session the API rejects", async () => {
    mockExportAuditLogs.mockRejectedValueOnce(
      new ConnectError("session expired", Code.Unauthenticated)
    );

    const { exportAuditLogs } = await import("./audit");

    await expect(exportAuditLogs("TENANT001", january)).resolves.toEqual({
      ok: false,
      reason: "signedOut",
    });
  });

  it.each([
    ["a role below tenant admin", Code.PermissionDenied],
    ["a period the API refuses", Code.InvalidArgument],
  ])("answers missing for %s", async (_label, code) => {
    mockExportAuditLogs.mockRejectedValueOnce(
      new ConnectError("refused", code)
    );

    const { exportAuditLogs } = await import("./audit");

    await expect(exportAuditLogs("TENANT001", january)).resolves.toEqual({
      ok: false,
      reason: "missing",
    });
  });

  it("lets any other failure reach the error boundary", async () => {
    mockExportAuditLogs.mockRejectedValueOnce(
      new ConnectError("database down", Code.Unavailable)
    );

    const { exportAuditLogs } = await import("./audit");

    await expect(exportAuditLogs("TENANT001", january)).rejects.toThrow(
      "database down"
    );
  });
});

describe("listAuditActorCandidates", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("answers the members the trimmed query finds, with only what the filter shows", async () => {
    mockListTenantUsers.mockResolvedValueOnce({
      users: [
        {
          email: "member-one@example.com",
          id: ADMIN_ID,
          name: "Member One",
          publicId: "USER001",
          role: "tenant_admin",
        },
        {
          email: "member-two@example.com",
          id: "018f0e6d-1000-7000-8000-000000000002",
          name: "Member Two",
          publicId: "USER002",
          role: "tenant_editor",
        },
      ],
    });

    const { listAuditActorCandidates } = await import("./audit");

    await expect(
      listAuditActorCandidates("TENANT001", "en", {
        limit: 20,
        query: " member ",
      })
    ).resolves.toEqual({
      actors: [
        {
          id: ADMIN_ID,
          name: "Member One",
          publicId: "USER001",
          role: "tenant_admin",
        },
        {
          id: "018f0e6d-1000-7000-8000-000000000002",
          name: "Member Two",
          publicId: "USER002",
          role: "tenant_editor",
        },
      ],
      ok: true,
    });
    expect(mockListTenantUsers).toHaveBeenCalledWith(
      { limit: 20, query: "member", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("asks for the first 100 members when given neither a limit nor a query", async () => {
    mockListTenantUsers.mockResolvedValueOnce({ users: [] });

    const { listAuditActorCandidates } = await import("./audit");

    await expect(listAuditActorCandidates("TENANT001", "en")).resolves.toEqual({
      actors: [],
      ok: true,
    });
    expect(mockListTenantUsers).toHaveBeenCalledWith(
      { limit: 100, query: "", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("requires a sign-in without a session, and asks the API nothing", async () => {
    mockGetAccessToken.mockResolvedValueOnce(null);

    const { listAuditActorCandidates } = await import("./audit");

    await expect(listAuditActorCandidates("TENANT001", "en")).resolves.toEqual({
      actors: [],
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
      requiresSignIn: true,
    });
    expect(mockListTenantUsers).not.toHaveBeenCalled();
  });

  it.each([
    {
      code: Code.Unauthenticated,
      name: "a session the API rejects",
      refusal: {
        message: "Your session is no longer valid. Please sign in again.",
        requiresSignIn: true,
      },
    },
    {
      code: Code.PermissionDenied,
      name: "a role the API refuses",
      refusal: {
        message:
          "You do not have permission to perform this action. Go back or use an account that does.",
        requiresSignIn: false,
      },
    },
  ])("answers no members for $name", async ({ code, refusal }) => {
    mockListTenantUsers.mockRejectedValueOnce(
      new ConnectError("refused", code)
    );

    const { listAuditActorCandidates } = await import("./audit");

    await expect(listAuditActorCandidates("TENANT001", "en")).resolves.toEqual({
      actors: [],
      ok: false,
      ...refusal,
    });
  });
});

describe("findAuditActor", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("answers the member the key names, not one whose name merely holds its public ID", async () => {
    mockListTenantUsers.mockResolvedValueOnce({
      users: [
        {
          id: "018f0e6d-1000-7000-8000-000000000777",
          name: "Fan of USER001",
          publicId: "USER777",
          role: "tenant_editor",
        },
        {
          id: ADMIN_ID,
          name: "Member One",
          publicId: "USER001",
          role: "tenant_admin",
        },
      ],
    });

    const { findAuditActor } = await import("./audit");

    await expect(
      findAuditActor("TENANT001", "en", { id: ADMIN_ID, publicId: "USER001" })
    ).resolves.toEqual({
      actor: {
        id: ADMIN_ID,
        name: "Member One",
        publicId: "USER001",
        role: "tenant_admin",
      },
      ok: true,
    });
    expect(mockListTenantUsers).toHaveBeenCalledWith(
      { limit: 100, query: "USER001", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("answers the member an older link names by public ID alone", async () => {
    mockListTenantUsers.mockResolvedValueOnce({
      users: [
        {
          id: ADMIN_ID,
          name: "Member One",
          publicId: "USER001",
          role: "tenant_admin",
        },
      ],
    });

    const { findAuditActor } = await import("./audit");

    await expect(
      findAuditActor("TENANT001", "en", { id: "", publicId: "USER001" })
    ).resolves.toMatchObject({ actor: { id: ADMIN_ID }, ok: true });
  });

  it("answers no member for a public ID no current member holds", async () => {
    mockListTenantUsers.mockResolvedValueOnce({ users: [] });

    const { findAuditActor } = await import("./audit");

    await expect(
      findAuditActor("TENANT001", "en", { id: "", publicId: "GONE001" })
    ).resolves.toEqual({ actor: undefined, ok: true });
  });

  it("answers no member for a key with no public ID to search by", async () => {
    const { findAuditActor } = await import("./audit");

    await expect(
      findAuditActor("TENANT001", "en", { id: ADMIN_ID, publicId: "" })
    ).resolves.toEqual({ actor: undefined, ok: true });
    expect(mockListTenantUsers).not.toHaveBeenCalled();
  });

  it("reports a read the API refused as a failure, not as no member", async () => {
    mockListTenantUsers.mockRejectedValueOnce(
      new ConnectError("not set up", Code.FailedPrecondition)
    );

    const { findAuditActor } = await import("./audit");

    await expect(
      findAuditActor("TENANT001", "en", { id: ADMIN_ID, publicId: "USER001" })
    ).resolves.toEqual({
      actor: undefined,
      message:
        "Could not load the actors to choose from. Please try again later.",
      ok: false,
      requiresSignIn: false,
    });
  });
});

describe("auditActorKey", () => {
  const ACTOR_ID = "018f0e6d-1000-7000-8000-000000000001";

  const member = {
    id: ACTOR_ID,
    name: "Admin",
    publicId: "ADMIN001",
    role: "admin",
  };

  beforeEach(() => {
    vi.resetModules();
  });

  it("asks by the key the filter names, reading nothing", async () => {
    const { auditActorKey } = await import("./audit");

    await expect(
      auditActorKey(
        "TENANT001",
        "en",
        { id: ACTOR_ID, publicId: "ADMIN001" },
        undefined
      )
    ).resolves.toBe(ACTOR_ID);
    expect(mockGetReader).not.toHaveBeenCalled();
  });

  it("asks an older address's public_id by the key of the member it names", async () => {
    const { auditActorKey } = await import("./audit");

    await expect(
      auditActorKey(
        "TENANT001",
        "en",
        { id: "", publicId: "ADMIN001" },
        { actor: member, ok: true }
      )
    ).resolves.toBe(ACTOR_ID);
    expect(mockGetReader).not.toHaveBeenCalled();
  });

  it("asks a public_id that names no member by the key of the reader it names", async () => {
    mockGetReader.mockResolvedValueOnce({
      ok: true,
      reader: { id: ACTOR_ID, publicId: "READER001" },
    });

    const { auditActorKey } = await import("./audit");

    await expect(
      auditActorKey(
        "TENANT001",
        "en",
        { id: "", publicId: "READER001" },
        { actor: undefined, ok: true }
      )
    ).resolves.toBe(ACTOR_ID);
    expect(mockGetReader).toHaveBeenCalledWith("TENANT001", "en", "READER001");
  });

  it("answers that a public_id names nobody of the tenant", async () => {
    mockGetReader.mockResolvedValueOnce({ notFound: true, ok: false });

    const { auditActorKey } = await import("./audit");

    await expect(
      auditActorKey(
        "TENANT001",
        "en",
        { id: "", publicId: "OTHER001" },
        { actor: undefined, ok: true }
      )
    ).resolves.toBeNull();
  });

  // The API refuses a value that is not a key, where an empty one would
  // answer every actor's entries.
  it("asks by the public_id itself when it could not be read back", async () => {
    mockGetReader.mockResolvedValueOnce({
      message: "Could not connect to the server.",
      ok: false,
      requiresSignIn: false,
    });

    const { auditActorKey } = await import("./audit");

    await expect(
      auditActorKey(
        "TENANT001",
        "en",
        { id: "", publicId: "READER001" },
        { actor: undefined, ok: true }
      )
    ).resolves.toBe("READER001");
  });
});
