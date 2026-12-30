import {
  BadRequestSchema,
  Code,
  ConnectError,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockIssueAccessTicket,
  mockListAccessTickets,
  mockRevokeAccessTicket,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockIssueAccessTicket: vi.fn(),
  mockListAccessTickets: vi.fn(),
  mockRevokeAccessTicket: vi.fn(),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    accessTickets: {
      issueAccessTicket: mockIssueAccessTicket,
      listAccessTickets: mockListAccessTickets,
      revokeAccessTicket: mockRevokeAccessTicket,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

const ticket = (publicId: string, createdAt: string) => ({
  createdAt,
  publicId,
  episodePublicId: "EPISODE001",
  episodeTitle: "Episode 1",
  expiresAt: "",
  note: "",
  revokedAt: "",
  seriesPublicId: "SERIES001",
  seriesTitle: "Series A",
  status: "active",
  userEmail: "reader@example.com",
  userName: "Reader",
  userPublicId: "USER001",
});

describe("listAccessTickets", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("passes the cursor token and the limit through and returns the tokens of the response", async () => {
    mockListAccessTickets.mockResolvedValue({
      nextToken: "next-page",
      previousToken: "previous-page",
      tickets: [],
    });

    const { accessTicketsCacheTag, listAccessTickets } =
      await import("./access-ticket");

    const result = await listAccessTickets("TENANT001", "en", {
      limit: 20,
      token: "current-page",
    });

    expect(mockListAccessTickets).toHaveBeenCalledWith(
      {
        activeOnly: false,
        episodeId: "",
        limit: 20,
        tenant: { tenantId: "TENANT001" },
        token: "current-page",
        userId: "",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      nextToken: "next-page",
      ok: true,
      previousToken: "previous-page",
    });
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      accessTicketsCacheTag("TENANT001")
    );
  });

  it("fetches the first page with an empty token", async () => {
    mockListAccessTickets.mockResolvedValue({ tickets: [] });

    const { listAccessTickets } = await import("./access-ticket");
    const result = await listAccessTickets("TENANT001", "en", {});

    expect(mockListAccessTickets).toHaveBeenCalledWith(
      {
        activeOnly: false,
        episodeId: "",
        limit: 20,
        tenant: { tenantId: "TENANT001" },
        token: "",
        userId: "",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    // A response that names no token still answers with empty strings, so the
    // caller never has to branch on their absence.
    expect(result).toMatchObject({
      nextToken: "",
      ok: true,
      previousToken: "",
    });
  });

  it("passes activeOnly and each filter by key together with the pagination", async () => {
    mockListAccessTickets.mockResolvedValue({ tickets: [] });

    const { listAccessTickets } = await import("./access-ticket");
    await listAccessTickets("TENANT001", "en", {
      activeOnly: true,
      episodeId: "018f0f90-0001-7000-8000-0000000e0001",
      token: "current-page",
      userId: "018f0f90-0001-7000-8000-00000000a0a1",
    });

    expect(mockListAccessTickets).toHaveBeenCalledWith(
      {
        activeOnly: true,
        episodeId: "018f0f90-0001-7000-8000-0000000e0001",
        limit: 20,
        tenant: { tenantId: "TENANT001" },
        token: "current-page",
        userId: "018f0f90-0001-7000-8000-00000000a0a1",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("returns the keyset order of the server without re-sorting it", async () => {
    mockListAccessTickets.mockResolvedValue({
      tickets: [
        ticket("TICKET002", "2026-04-01T00:00:00Z"),
        ticket("TICKET001", "2026-06-01T00:00:00Z"),
      ],
    });

    const { listAccessTickets } = await import("./access-ticket");
    const result = await listAccessTickets("TENANT001", "en", {});

    expect(result.tickets.map((item) => item.publicId)).toEqual([
      "TICKET002",
      "TICKET001",
    ]);
  });

  it("returns a result with no token when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { listAccessTickets } = await import("./access-ticket");

    const result = await listAccessTickets("TENANT001", "en", {
      token: "current-page",
    });

    expect(mockListAccessTickets).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      nextToken: "",
      ok: false,
      previousToken: "",
      tickets: [],
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("returns a result with no token when the fetch fails", async () => {
    mockListAccessTickets.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { listAccessTickets } = await import("./access-ticket");

    const result = await listAccessTickets("TENANT001", "en", {
      token: "current-page",
    });

    expect(result).toMatchObject({
      nextToken: "",
      ok: false,
      previousToken: "",
      tickets: [],
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("says when the server refuses the page token the request carried", async () => {
    mockListAccessTickets.mockRejectedValue(
      new ConnectError("token is invalid", Code.InvalidArgument)
    );

    const { listAccessTickets } = await import("./access-ticket");

    expect(
      await listAccessTickets("TENANT001", "en", { token: "issued-elsewhere" })
    ).toMatchObject({ ok: false, rejectedToken: true });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("keeps each known status and reads an unknown one as active", async () => {
    mockListAccessTickets.mockResolvedValue({
      tickets: ["active", "expired", "revoked", "paused"].map((status) => ({
        ...ticket(`TICKET-${status}`, "2026-01-05T11:00:00Z"),
        status,
      })),
    });

    const { listAccessTickets } = await import("./access-ticket");
    const result = await listAccessTickets("TENANT001", "en");

    expect(result.tickets.map((item) => item.status)).toEqual([
      "active",
      "expired",
      "revoked",
      "active",
    ]);
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListAccessTickets.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { listAccessTickets } = await import("./access-ticket");

    await expect(listAccessTickets("TENANT001", "en")).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

const notFound = (field: string) =>
  new ConnectError("not found", Code.NotFound, undefined, [
    { desc: BadRequestSchema, value: { fieldViolations: [{ field }] } },
  ]);

const issue = async () => {
  const { issueAccessTicket } = await import("./access-ticket");

  return issueAccessTicket(
    {
      episodeId: "EPISODE001-ID",
      tenantId: "TENANT001",
      userId: "USER001-ID",
    },
    "en"
  );
};

describe("issueAccessTicket", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("addresses the user and the episode by their internal IDs", async () => {
    mockIssueAccessTicket.mockRejectedValue(notFound("user_id"));

    await issue();

    expect(mockIssueAccessTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        episodeId: "EPISODE001-ID",
        userId: "USER001-ID",
      }),
      expect.anything()
    );
  });

  it("passes on whether the server created the ticket or returned an existing one", async () => {
    mockIssueAccessTicket.mockResolvedValueOnce({
      created: false,
      ticket: ticket("TICKET000001", "2026-01-05T11:00:00Z"),
    });

    expect(await issue()).toMatchObject({
      created: false,
      ok: true,
      ticket: { publicId: "TICKET000001" },
    });
  });

  it("says the user was not found when the server names user_id", async () => {
    mockIssueAccessTicket.mockRejectedValue(notFound("user_id"));

    expect(await issue()).toEqual({
      message: "That user was not found.",
      ok: false,
    });
  });

  it("says the episode was not found when the server names episode_id", async () => {
    mockIssueAccessTicket.mockRejectedValue(notFound("episode_id"));

    expect(await issue()).toEqual({
      message: "That episode was not found.",
      ok: false,
    });
  });
});

const revoke = async () => {
  const { revokeAccessTicket } = await import("./access-ticket");

  return revokeAccessTicket("TENANT001", "TICKET001-ID", "en");
};

describe("revokeAccessTicket", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("names the ticket by its internal ID and returns it as revoked", async () => {
    mockRevokeAccessTicket.mockResolvedValueOnce({
      ticket: {
        ...ticket("TICKET000001", "2026-01-05T11:00:00Z"),
        revokedAt: "2026-02-01T00:00:00Z",
        status: "revoked",
      },
    });

    expect(await revoke()).toMatchObject({
      ok: true,
      ticket: {
        publicId: "TICKET000001",
        revokedAt: "2026-02-01T00:00:00Z",
        status: "revoked",
      },
    });
    expect(mockRevokeAccessTicket).toHaveBeenCalledExactlyOnceWith(
      { accessTicketId: "TICKET001-ID", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  // The server names no field here: the ticket is the only record a revoke asks for.
  it("says the ticket could not be found", async () => {
    mockRevokeAccessTicket.mockRejectedValueOnce(
      new ConnectError("access ticket not found", Code.NotFound)
    );

    expect(await revoke()).toEqual({
      message:
        "The requested item could not be found. Go back and open it from the list.",
      ok: false,
    });
  });

  it("rethrows an ended session for the Action to send to sign-in", async () => {
    const error = new ConnectError("session expired", Code.Unauthenticated);
    mockRevokeAccessTicket.mockRejectedValueOnce(error);

    await expect(revoke()).rejects.toBe(error);
  });
});
