import type * as NextHeadersModule from "next/headers";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type * as AuthSessionModule from "#lib/auth-session";
import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockGetAccessToken,
  mockCookies,
  mockGetTenantDisplayLocale,
  mockIssueAccessTicket,
  mockListAllEpisodesForTenant,
  mockRedirect,
  mockRevokeAccessTicket,
  mockUpdateTag,
  mockVerifyAdminSession,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockCookies: vi.fn(),
  mockGetTenantDisplayLocale: vi.fn(),
  mockIssueAccessTicket: vi.fn(),
  mockListAllEpisodesForTenant: vi.fn(),
  mockRedirect: vi.fn(),
  mockRevokeAccessTicket: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
}));

vi.mock("next/headers", async (importOriginal) => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return {
    ...(await importOriginal<typeof NextHeadersModule>()),
    cookies: mockCookies,
    headers: requestWithoutSession.headers,
  };
});

vi.mock("#lib/auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthSessionModule>()),
  verifyAdminSession: mockVerifyAdminSession,
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/public-api", () => ({
  getTenantDisplayLocale: mockGetTenantDisplayLocale,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/access-ticket", () => ({
  accessTicketsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:access-tickets`,
  issueAccessTicket: mockIssueAccessTicket,
  revokeAccessTicket: mockRevokeAccessTicket,
}));

vi.mock("#lib/episode", () => ({
  listAllEpisodesForTenant: mockListAllEpisodesForTenant,
}));

const TENANT_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

const setLocaleCookie = (value?: string) => {
  mockCookies.mockResolvedValue({
    get: (name: string) =>
      name === "publira_locale" && value !== undefined
        ? { name, value }
        : undefined,
  });
};

const issueFormData = (): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("user_id", "018f0e6a-5000-7000-8000-000000000001");
  formData.set("episode_id", "018f0e6a-5000-7000-8000-000000000002");
  formData.set("expires_at", "");
  formData.set("note", "Review access");

  return formData;
};

const ticket = (status: string) => ({
  status,
  createdAt: "2026-01-05T11:00:00Z",
  episodePublicId: "EPISODE001",
  episodeTitle: "Episode 1",
  expiresAt: "",
  id: "018f0e6a-5000-7000-8000-000000000003",
  note: "",
  publicId: "TICKET000001",
  revokedAt: "",
  seriesPublicId: "SERIES001",
  seriesTitle: "Series 1",
  userEmail: "reader@example.com",
  userName: "Reader",
  userPublicId: "USER001",
});

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./access-ticket-actions");
});

beforeEach(() => {
  setLocaleCookie("en");
});

describe("issueAccessTicketAction", () => {
  beforeEach(() => {
    vi.resetModules();
    // `withAdminSessionReauth` resolves the session before the mutation runs;
    // without a token the Action under test would redirect to /login.
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("returns to the list with the issued notice when the ticket was created", async () => {
    mockIssueAccessTicket.mockResolvedValueOnce({
      created: true,
      ok: true,
      ticket: ticket("active"),
    });

    const { issueAccessTicketAction } = await import("./access-ticket-actions");
    await issueAccessTicketAction(null, issueFormData());

    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:access-tickets`
    );
    expect(mockRedirect).toHaveBeenCalledWith("/access-tickets?created=1");
  });

  it("says the pair already has an active ticket instead of reporting a new one", async () => {
    mockIssueAccessTicket.mockResolvedValueOnce({
      created: false,
      ok: true,
      ticket: ticket("active"),
    });

    const { issueAccessTicketAction } = await import("./access-ticket-actions");
    const result = await issueAccessTicketAction(null, issueFormData());

    expect(result).toEqual({
      message:
        "The same user and episode already have an active ticket. Its expiry and note were left as they were; to change them, revoke it from the list and issue a new one.",
      ok: false,
    });
    // The message points at the list, which has to show that ticket.
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:access-tickets`
    );
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("asks for the expired ticket the pair already has to be revoked first", async () => {
    mockIssueAccessTicket.mockResolvedValueOnce({
      created: false,
      ok: true,
      ticket: ticket("expired"),
    });

    const { issueAccessTicketAction } = await import("./access-ticket-actions");
    const result = await issueAccessTicketAction(null, issueFormData());

    expect(result).toEqual({
      message:
        "An expired ticket for the same user and episode has not been revoked. Revoke it from the list before setting a new expiry.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("issueAccessTicketAction on a form or a request that is refused", () => {
  const NOW = "2026-06-01T12:00:00Z";

  // Only the clock is faked, so what waits on a real timer still runs.
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(Temporal.Instant.from(NOW).epochMilliseconds);
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    [
      "an expiry in the past",
      "expires_at",
      "2026-06-01T11:59:59Z",
      "The expiry must be in the future.",
    ],
    [
      "an expiry at the current time",
      "expires_at",
      NOW,
      "The expiry must be in the future.",
    ],
    [
      "an expiry without an offset",
      "expires_at",
      "2026-06-02T12:00:00",
      "The expiry is not a valid date and time.",
    ],
    ["a missing reader", "user_id", "", "Select a reader."],
    ["a missing episode", "episode_id", "", "Select an episode."],
  ])(
    "refuses %s beside its field and sends nothing",
    async (_case, field, value, message) => {
      const formData = issueFormData();
      formData.set(field, value);

      const { issueAccessTicketAction } =
        await import("./access-ticket-actions");

      const result = await issueAccessTicketAction(null, formData);

      expect(result).toEqual({
        fieldErrors: { [field]: message },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockIssueAccessTicket).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it("sends an expiry that is still to come", async () => {
    mockIssueAccessTicket.mockResolvedValueOnce({
      created: true,
      ok: true,
      ticket: ticket("active"),
    });

    const formData = issueFormData();
    formData.set("expires_at", "2026-06-01T12:00:01Z");

    const { issueAccessTicketAction } = await import("./access-ticket-actions");
    await issueAccessTicketAction(null, formData);

    expect(mockIssueAccessTicket).toHaveBeenCalledExactlyOnceWith(
      {
        episodeId: "018f0e6a-5000-7000-8000-000000000002",
        expiresAt: "2026-06-01T12:00:01Z",
        note: "Review access",
        tenantId: TENANT_ID,
        userId: "018f0e6a-5000-7000-8000-000000000001",
      },
      "en"
    );
  });

  it("passes the API's refusal through and leaves the list alone", async () => {
    mockIssueAccessTicket.mockResolvedValueOnce({
      message: "That user is not active.",
      ok: false,
    });

    const { issueAccessTicketAction } = await import("./access-ticket-actions");
    const result = await issueAccessTicketAction(null, issueFormData());

    expect(result).toEqual({ message: "That user is not active.", ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("a malformed tenant ID", () => {
  it("is refused with a locale cookie set, before anything is sent", async () => {
    mockGetAccessToken.mockResolvedValue("session-token");

    const { issueAccessTicketInPlaceAction } =
      await import("./access-ticket-actions");

    const formData = issueFormData();
    formData.set("tenant_id", "not-a-tenant");

    await expect(
      issueAccessTicketInPlaceAction(null, formData)
    ).rejects.toThrow("tenant_id is missing or is not a tenant id");
    expect(mockGetTenantDisplayLocale).not.toHaveBeenCalled();
    expect(mockGetAccessToken).not.toHaveBeenCalled();
    expect(mockIssueAccessTicket).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("issueAccessTicketInPlaceAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reports the issued ticket in the state and refreshes the list without leaving the page", async () => {
    mockIssueAccessTicket.mockResolvedValueOnce({
      created: true,
      ok: true,
      ticket: ticket("active"),
    });

    const { issueAccessTicketInPlaceAction } =
      await import("./access-ticket-actions");

    const result = await issueAccessTicketInPlaceAction(null, issueFormData());

    expect(result).toEqual({
      message: "The ticket was issued.",
      ok: true,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:access-tickets`
    );
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("says the pair already has a ticket, as the ticket screen does", async () => {
    mockIssueAccessTicket.mockResolvedValueOnce({
      created: false,
      ok: true,
      ticket: ticket("active"),
    });

    const { issueAccessTicketInPlaceAction } =
      await import("./access-ticket-actions");

    const result = await issueAccessTicketInPlaceAction(null, issueFormData());

    expect(result).toMatchObject({ ok: false });
    expect(result?.message).toContain("already have an active ticket");
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

const revokeFormData = (ticketId: string): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("access_ticket_id", ticketId);

  return formData;
};

describe("revokeAccessTicketAction", () => {
  const ticketId = "018f0e6a-5000-7000-8000-000000000003";

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("revokes the ticket and refreshes the list", async () => {
    mockRevokeAccessTicket.mockResolvedValueOnce({ ok: true });

    const { revokeAccessTicketAction } =
      await import("./access-ticket-actions");

    const result = await revokeAccessTicketAction(
      null,
      revokeFormData(ticketId)
    );

    expect(result).toEqual({ message: "The ticket was revoked.", ok: true });
    expect(mockRevokeAccessTicket).toHaveBeenCalledWith(
      TENANT_ID,
      ticketId,
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:access-tickets`
    );
  });

  it("sends no request for a ticket ID that is not one", async () => {
    const { revokeAccessTicketAction } =
      await import("./access-ticket-actions");

    const result = await revokeAccessTicketAction(
      null,
      revokeFormData("TICKET000001")
    );

    expect(result).toEqual({
      message: "The ticket to revoke is not valid.",
      ok: false,
    });
    expect(mockRevokeAccessTicket).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes the API's refusal through and leaves the list alone", async () => {
    mockRevokeAccessTicket.mockResolvedValueOnce({
      message: "This ticket has already been revoked.",
      ok: false,
    });

    const { revokeAccessTicketAction } =
      await import("./access-ticket-actions");

    const result = await revokeAccessTicketAction(
      null,
      revokeFormData(ticketId)
    );

    expect(result).toEqual({
      message: "This ticket has already been revoked.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("listEpisodeOptionsAction", () => {
  const SERIES_ID = "018f0e6a-5000-7000-8000-000000000010";

  beforeEach(() => {
    vi.resetModules();
  });

  it("offers the series' episodes for the tenant the session is confirmed for", async () => {
    mockListAllEpisodesForTenant.mockResolvedValueOnce({
      episodes: [
        {
          id: "018f0e6a-5000-7000-8000-000000000002",
          publicId: "EPISODE001",
          title: "Episode 1",
        },
      ],
      ok: true,
    });

    const { listEpisodeOptionsAction } =
      await import("./access-ticket-actions");

    await expect(
      listEpisodeOptionsAction(TENANT_ID, SERIES_ID)
    ).resolves.toEqual({
      episodes: [
        {
          id: "018f0e6a-5000-7000-8000-000000000002",
          publicId: "EPISODE001",
          title: "Episode 1",
        },
      ],
      ok: true,
    });
    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockListAllEpisodesForTenant).toHaveBeenCalledWith(
      { seriesId: SERIES_ID, tenantId: TENANT_ID },
      "en"
    );
  });

  it("passes the API's refusal through with no episodes", async () => {
    mockListAllEpisodesForTenant.mockResolvedValueOnce({
      message: "The episodes could not be read.",
      ok: false,
    });

    const { listEpisodeOptionsAction } =
      await import("./access-ticket-actions");

    await expect(
      listEpisodeOptionsAction(TENANT_ID, SERIES_ID)
    ).resolves.toEqual({
      episodes: [],
      message: "The episodes could not be read.",
      ok: false,
    });
  });

  it("reads nothing for a series ID that is not one", async () => {
    const { listEpisodeOptionsAction } =
      await import("./access-ticket-actions");

    const result = await listEpisodeOptionsAction(TENANT_ID, "SERIES001");

    expect(result).toMatchObject({ episodes: [], ok: false });
    expect(mockVerifyAdminSession).not.toHaveBeenCalled();
    expect(mockListAllEpisodesForTenant).not.toHaveBeenCalled();
  });

  // An Action's arguments come from the client, so the language it reads in
  // is resolved on the server, as every console screen resolves it.
  it("reads the episodes in the language of the operator's locale cookie", async () => {
    setLocaleCookie("ja");
    mockListAllEpisodesForTenant.mockResolvedValueOnce({
      episodes: [],
      ok: true,
    });

    const { listEpisodeOptionsAction } =
      await import("./access-ticket-actions");

    await listEpisodeOptionsAction(TENANT_ID, SERIES_ID);

    expect(mockGetTenantDisplayLocale).not.toHaveBeenCalled();
    expect(mockListAllEpisodesForTenant).toHaveBeenCalledWith(
      { seriesId: SERIES_ID, tenantId: TENANT_ID },
      "ja"
    );
  });

  it("reads the episodes in the tenant's default language when there is no cookie", async () => {
    setLocaleCookie();
    mockGetTenantDisplayLocale.mockResolvedValueOnce("ko");
    mockListAllEpisodesForTenant.mockResolvedValueOnce({
      episodes: [],
      ok: true,
    });

    const { listEpisodeOptionsAction } =
      await import("./access-ticket-actions");

    await listEpisodeOptionsAction(TENANT_ID, SERIES_ID);

    expect(mockGetTenantDisplayLocale).toHaveBeenCalledWith(TENANT_ID);
    expect(mockListAllEpisodesForTenant).toHaveBeenCalledWith(
      { seriesId: SERIES_ID, tenantId: TENANT_ID },
      "ko"
    );
  });

  // The tenant comes from the client, and the episodes are read with the
  // service credential, which answers for any tenant.
  it("reads no episode for an operator the tenant turns away", async () => {
    const loginRedirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminSession.mockRejectedValueOnce(loginRedirect);

    const { listEpisodeOptionsAction } =
      await import("./access-ticket-actions");

    await expect(listEpisodeOptionsAction(TENANT_ID, SERIES_ID)).rejects.toBe(
      loginRedirect
    );

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockListAllEpisodesForTenant).not.toHaveBeenCalled();
  });
});

const expectNothingSent = () => {
  expect(mockIssueAccessTicket).not.toHaveBeenCalled();
  expect(mockRevokeAccessTicket).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const writes = [
    [
      "issueAccessTicketAction",
      async (actions: typeof import("./access-ticket-actions")) =>
        await actions.issueAccessTicketAction(null, issueFormData()),
    ],
    [
      "issueAccessTicketInPlaceAction",
      async (actions: typeof import("./access-ticket-actions")) =>
        await actions.issueAccessTicketInPlaceAction(null, issueFormData()),
    ],
    [
      "revokeAccessTicketAction",
      async (actions: typeof import("./access-ticket-actions")) =>
        await actions.revokeAccessTicketAction(
          null,
          revokeFormData("018f0e6a-5000-7000-8000-000000000003")
        ),
    ],
  ] as const;

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (_name, run) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(
        run(await import("./access-ticket-actions"))
      ).rejects.toThrow("cross-origin request");

      expectNothingSent();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken, mockRedirect);

      await expectSignInRedirect(run(await import("./access-ticket-actions")));

      expectNothingSent();
    }
  );
});
