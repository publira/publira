import {
  Code,
  ConnectError,
  isUnauthenticatedRpcError,
} from "@publira/api-client/errors";
import { cacheLife, cacheTag } from "next/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  announcementsCacheTag,
  pinnedAnnouncementCacheTag,
} from "./announcements";

const {
  mockGetAnnouncement,
  mockGetPinnedAnnouncement,
  mockListAnnouncements,
  mockMarkAllAnnouncementsAsRead,
  mockMarkAnnouncementAsRead,
  mockResolveAccessToken,
} = vi.hoisted(() => ({
  mockGetAnnouncement: vi.fn(),
  mockGetPinnedAnnouncement: vi.fn(),
  mockListAnnouncements: vi.fn(),
  mockMarkAllAnnouncementsAsRead: vi.fn(),
  mockMarkAnnouncementAsRead: vi.fn(),
  mockResolveAccessToken: vi.fn(),
}));

vi.mock("./api-client", () => ({
  apiClient: {
    auth: {
      getAnnouncement: mockGetAnnouncement,
      getPinnedAnnouncement: mockGetPinnedAnnouncement,
      listAnnouncements: mockListAnnouncements,
      markAllAnnouncementsAsRead: mockMarkAllAnnouncementsAsRead,
      markAnnouncementAsRead: mockMarkAnnouncementAsRead,
    },
  },
  buildClientAddressHeaders: () =>
    Promise.resolve({ headers: { "X-Forwarded-For": "203.0.113.7" } }),
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

const importAnnouncements = () => import("./announcements");

const tenantId = "11111111-1111-4111-8111-111111111111";
const announcementId = "22222222-2222-4222-8222-222222222222";

const rawItem = {
  body: "Body",
  createdAt: "2026-04-05T10:00:00Z",
  id: announcementId,
  isRead: false,
  linkUrl: "/series/S001",
  locale: "en",
  title: "Announcement",
};

describe("web-storefront announcements", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue("sid_001");
  });

  it("listMyAnnouncements: maps the announcements and the cursor tokens", async () => {
    const { listMyAnnouncements } = await importAnnouncements();

    mockListAnnouncements.mockResolvedValueOnce({
      announcements: [
        {
          body: "Body",
          createdAt: "2026-04-05T10:00:00Z",
          id: "N001",
          isRead: false,
          linkUrl: "/series/S001",
          locale: "en",
          title: "Announcement",
        },
      ],
      nextToken: "djF8Zg",
      previousToken: "",
    });

    await expect(
      listMyAnnouncements("TENANT001", { locale: "en" })
    ).resolves.toEqual({
      announcements: [
        {
          body: "Body",
          createdAt: "2026-04-05T10:00:00Z",
          id: "N001",
          isRead: false,
          linkUrl: "/series/S001",
          locale: "en",
          title: "Announcement",
        },
      ],
      nextToken: "djF8Zg",
      ok: true,
      previousToken: "",
    });
    // The tenant console publishes announcements without this storefront, so
    // a browser asks again once its copy is a minute old.
    expect(vi.mocked(cacheLife)).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
    expect(vi.mocked(cacheTag)).toHaveBeenCalledExactlyOnceWith(
      announcementsCacheTag("TENANT001")
    );
  });

  it("listMyAnnouncements: drops a link that would leave the site, and keeps a path and an http(s) URL", async () => {
    const { listMyAnnouncements } = await importAnnouncements();

    mockListAnnouncements.mockResolvedValueOnce({
      announcements: [
        "//evil.example",
        "/\\evil.example",
        "/\t/evil.example",
        "mailto:ops@example.com",
        "",
        " /series/S001 ",
        "https://example.com/status",
      ].map((linkUrl, index) => ({
        ...rawItem,
        id: `N00${index}`,
        linkUrl,
      })),
    });

    const result = await listMyAnnouncements("TENANT001", {
      locale: "en",
    });

    expect(result.announcements.map(({ linkUrl }) => linkUrl)).toEqual([
      null,
      null,
      null,
      null,
      null,
      "/series/S001",
      "https://example.com/status",
    ]);
  });

  it("listMyAnnouncements: asks for the first page of 20 when no token is given", async () => {
    const { listMyAnnouncements } = await importAnnouncements();
    mockListAnnouncements.mockResolvedValueOnce({ announcements: [] });

    await listMyAnnouncements("TENANT001", { locale: "en" });

    expect(mockListAnnouncements).toHaveBeenCalledWith(
      { limit: 20, locale: "en", tenant: { tenantId: "TENANT001" }, token: "" },
      expect.anything()
    );
  });

  it("listMyAnnouncements: reads the list signed out with the reader's address and no bearer token", async () => {
    const { listMyAnnouncements } = await importAnnouncements();
    mockResolveAccessToken.mockResolvedValueOnce("");
    mockListAnnouncements.mockResolvedValueOnce({ announcements: [rawItem] });

    await expect(
      listMyAnnouncements("TENANT001", { locale: "en" })
    ).resolves.toMatchObject({ announcements: [{ id: rawItem.id }], ok: true });
    expect(mockListAnnouncements).toHaveBeenCalledWith(expect.anything(), {
      headers: { "X-Forwarded-For": "203.0.113.7" },
    });
  });

  it("listMyAnnouncements: sends the token and the limit as they are", async () => {
    const { listMyAnnouncements } = await importAnnouncements();
    mockListAnnouncements.mockResolvedValueOnce({ announcements: [] });

    await listMyAnnouncements("TENANT001", {
      limit: 5,
      locale: "en",
      token: "djF8Zg",
    });

    expect(mockListAnnouncements).toHaveBeenCalledWith(
      {
        limit: 5,
        locale: "en",
        tenant: { tenantId: "TENANT001" },
        token: "djF8Zg",
      },
      expect.anything()
    );
  });

  it("listMyAnnouncements: asks in the reader's locale and keeps the one each row was served in", async () => {
    const { listMyAnnouncements } = await importAnnouncements();
    mockListAnnouncements.mockResolvedValueOnce({
      announcements: [
        { ...rawItem, id: "N001", locale: "en" },
        { ...rawItem, id: "N002", locale: "ja" },
        { ...rawItem, id: "N003", locale: "" },
      ],
    });

    const result = await listMyAnnouncements("TENANT001", {
      locale: "en",
    });

    expect(mockListAnnouncements).toHaveBeenCalledWith(
      expect.objectContaining({ locale: "en" }),
      expect.anything()
    );
    // An unreadable served locale claims no fallback it cannot name.
    expect(
      result.announcements.map(({ id, locale }) => ({ id, locale }))
    ).toEqual([
      { id: "N001", locale: "en" },
      { id: "N002", locale: "ja" },
      { id: "N003", locale: "en" },
    ]);
  });

  it("listMyAnnouncements: reports an unreachable API as the section's message", async () => {
    const { listMyAnnouncements } = await importAnnouncements();
    mockListAnnouncements.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(
      listMyAnnouncements("TENANT001", { locale: "en" })
    ).resolves.toEqual({
      announcements: [],
      message: "Could not connect to the server. Please try again later.",
      nextToken: "",
      ok: false,
      previousToken: "",
    });
  });

  it("listMyAnnouncements: reports a rejected session as the section's message", async () => {
    const { listMyAnnouncements } = await importAnnouncements();
    mockListAnnouncements.mockRejectedValueOnce(
      new ConnectError("session expired", Code.Unauthenticated)
    );

    await expect(
      listMyAnnouncements("TENANT001", { locale: "en" })
    ).resolves.toMatchObject({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
  });

  it("listMyAnnouncements: throws a failure it cannot explain without handing out the caught error", async () => {
    const { listMyAnnouncements } = await importAnnouncements();
    const error = new ConnectError("boom", Code.Internal);
    mockListAnnouncements.mockRejectedValueOnce(error);

    // The error the cache scope caught never leaves it, so what is thrown is
    // built outside from the scope's verdict alone — the same thing a
    // production build sees once the boundary has stripped the `Code`.
    await expect(
      listMyAnnouncements("TENANT001", { locale: "en" })
    ).rejects.toSatisfy(
      (cause: unknown) =>
        cause !== error &&
        cause instanceof Error &&
        cause.message ===
          "Could not load the announcements. Please try again later."
    );
  });

  it("getMyAnnouncement: maps the announcement and the locales it is published in", async () => {
    const { getMyAnnouncement } = await importAnnouncements();

    mockGetAnnouncement.mockResolvedValueOnce({
      announcement: {
        body: "Body",
        createdAt: "2026-04-05T10:00:00Z",
        id: announcementId,
        isRead: false,
        linkUrl: "/series/S001",
        locale: "ja",
        title: "Announcement",
      },
      locales: ["en", "ja"],
    });

    await expect(
      getMyAnnouncement(tenantId, announcementId, "en", "sid_001")
    ).resolves.toEqual({
      ok: true,
      value: {
        body: "Body",
        createdAt: "2026-04-05T10:00:00Z",
        id: announcementId,
        isRead: false,
        linkUrl: "/series/S001",
        locale: "ja",
        publishedLocales: ["en", "ja"],
        title: "Announcement",
      },
    });
    expect(mockGetAnnouncement).toHaveBeenCalledWith(
      { announcementId, locale: "en", tenant: { tenantId } },
      expect.anything()
    );
    expect(mockListAnnouncements).not.toHaveBeenCalled();
    // The tenant console publishes announcements without this storefront, so
    // a browser asks again once its copy is a minute old.
    expect(vi.mocked(cacheLife)).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
  });

  it("getMyAnnouncement: trims the ids before it asks the API", async () => {
    const { getMyAnnouncement } = await importAnnouncements();
    mockGetAnnouncement.mockResolvedValueOnce({
      announcement: {
        body: "Body",
        createdAt: "2026-04-05T10:00:00Z",
        id: announcementId,
        isRead: false,
        linkUrl: "/series/S001",
        title: "Announcement",
      },
    });

    await expect(
      getMyAnnouncement(
        `  ${tenantId}  `,
        `  ${announcementId}  `,
        "en",
        "sid_001"
      )
    ).resolves.toMatchObject({
      ok: true,
      value: { id: announcementId },
    });
    expect(mockGetAnnouncement).toHaveBeenCalledWith(
      { announcementId, locale: "en", tenant: { tenantId } },
      expect.anything()
    );
  });

  it("getMyAnnouncement: answers null for an id that is not a UUID without calling the API", async () => {
    const { getMyAnnouncement } = await importAnnouncements();

    await expect(
      getMyAnnouncement("TENANT001", announcementId, "en", "sid_001")
    ).resolves.toEqual({ ok: true, value: null });
    await expect(
      getMyAnnouncement(tenantId, "N001", "en", "sid_001")
    ).resolves.toEqual({
      ok: true,
      value: null,
    });
    await expect(
      getMyAnnouncement(tenantId, "   ", "en", "sid_001")
    ).resolves.toEqual({
      ok: true,
      value: null,
    });
    expect(mockGetAnnouncement).not.toHaveBeenCalled();
  });

  it("getMyAnnouncement: answers null without a session, without calling the API", async () => {
    const { getMyAnnouncement } = await importAnnouncements();

    await expect(
      getMyAnnouncement(tenantId, announcementId, "en", "")
    ).resolves.toEqual({ ok: true, value: null });
    expect(mockGetAnnouncement).not.toHaveBeenCalled();
  });

  it("getMyAnnouncement: answers null for an announcement the API does not find", async () => {
    const { getMyAnnouncement } = await importAnnouncements();
    mockGetAnnouncement.mockRejectedValueOnce(
      new ConnectError("announcement not found", Code.NotFound)
    );

    await expect(
      getMyAnnouncement(
        tenantId,
        "33333333-3333-4333-8333-333333333333",
        "en",
        "sid_001"
      )
    ).resolves.toEqual({ ok: true, value: null });
    expect(mockListAnnouncements).not.toHaveBeenCalled();
  });

  it("getMyAnnouncement: answers null for a response that carries no announcement", async () => {
    const { getMyAnnouncement } = await importAnnouncements();
    mockGetAnnouncement.mockResolvedValueOnce({});

    await expect(
      getMyAnnouncement(tenantId, announcementId, "en", "sid_001")
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("getMyAnnouncement: says the read failed when the API cannot be reached", async () => {
    const { getMyAnnouncement } = await importAnnouncements();
    mockGetAnnouncement.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(
      getMyAnnouncement(tenantId, announcementId, "en", "sid_001")
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });

  it("getMyAnnouncement: throws a rejected session as unauthenticated, not as a bug", async () => {
    const { getMyAnnouncement } = await importAnnouncements();
    const error = new ConnectError("session expired", Code.Unauthenticated);
    mockGetAnnouncement.mockRejectedValueOnce(error);

    // Rebuilt outside the cache scope from its verdict, so the `Code` that
    // sends the reader back through sign-in survives a production build.
    await expect(
      getMyAnnouncement(tenantId, announcementId, "en", "sid_001")
    ).rejects.toSatisfy(
      (cause: unknown) => cause !== error && isUnauthenticatedRpcError(cause)
    );
  });

  it("getMyAnnouncement: throws a failure it cannot explain without handing out the caught error", async () => {
    const { getMyAnnouncement } = await importAnnouncements();
    const error = new ConnectError("boom", Code.Internal);
    mockGetAnnouncement.mockRejectedValueOnce(error);

    await expect(
      getMyAnnouncement(tenantId, announcementId, "en", "sid_001")
    ).rejects.toSatisfy(
      (cause: unknown) =>
        cause instanceof Error && !(cause instanceof ConnectError)
    );
  });

  it.each(["markAnnouncementAsRead", "markAllAnnouncementsAsRead"] as const)(
    "%s: asks a reader with no session to sign in again without calling the API",
    async (name) => {
      const lib = await importAnnouncements();

      await expect(
        name === "markAnnouncementAsRead"
          ? lib.markAnnouncementAsRead(tenantId, announcementId, "en", "")
          : lib.markAllAnnouncementsAsRead(tenantId, "en", "")
      ).resolves.toEqual({
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      });
      expect(mockMarkAnnouncementAsRead).not.toHaveBeenCalled();
      expect(mockMarkAllAnnouncementsAsRead).not.toHaveBeenCalled();
    }
  );

  it("markAnnouncementAsRead: marks the announcement it is given", async () => {
    const { markAnnouncementAsRead } = await importAnnouncements();
    mockMarkAnnouncementAsRead.mockResolvedValueOnce({ marked: true });

    await expect(
      markAnnouncementAsRead(tenantId, announcementId, "en", "sid_001")
    ).resolves.toEqual({ ok: true });
    expect(mockMarkAnnouncementAsRead).toHaveBeenCalledWith(
      { announcementId, tenant: { tenantId } },
      expect.anything()
    );
  });

  it("markAllAnnouncementsAsRead: succeeds when nothing was left to mark", async () => {
    const { markAllAnnouncementsAsRead } = await importAnnouncements();
    mockMarkAllAnnouncementsAsRead.mockResolvedValueOnce({ markedCount: 0 });

    await expect(
      markAllAnnouncementsAsRead(tenantId, "en", "sid_001")
    ).resolves.toEqual({
      ok: true,
    });
  });

  it("the mark-as-read writes say why the API refused them", async () => {
    const { markAllAnnouncementsAsRead, markAnnouncementAsRead } =
      await importAnnouncements();

    const refusal = new ConnectError("slow down", Code.ResourceExhausted);
    mockMarkAnnouncementAsRead.mockRejectedValueOnce(refusal);
    mockMarkAllAnnouncementsAsRead.mockRejectedValueOnce(refusal);

    const refused = {
      message:
        "Too many requests in a short time. Please wait a moment and try again.",
      ok: false,
    };

    await expect(
      markAnnouncementAsRead(tenantId, announcementId, "en", "sid_001")
    ).resolves.toEqual(refused);
    await expect(
      markAllAnnouncementsAsRead(tenantId, "en", "sid_001")
    ).resolves.toEqual(refused);
  });

  it.each([
    ["a rejected session", Code.Unauthenticated],
    ["a failure it cannot explain", Code.Internal],
  ])("the mark-as-read writes throw %s", async (_label, code) => {
    const { markAllAnnouncementsAsRead, markAnnouncementAsRead } =
      await importAnnouncements();

    const error = new ConnectError("boom", code);
    mockMarkAnnouncementAsRead.mockRejectedValueOnce(error);
    mockMarkAllAnnouncementsAsRead.mockRejectedValueOnce(error);

    await expect(
      markAnnouncementAsRead(tenantId, announcementId, "en", "sid_001")
    ).rejects.toBe(error);
    await expect(
      markAllAnnouncementsAsRead(tenantId, "en", "sid_001")
    ).rejects.toBe(error);
  });
});

describe("web-storefront announcement page", () => {
  it("reads one announcement without a session, in the reader's locale", async () => {
    const { getAnnouncement } = await importAnnouncements();
    mockGetAnnouncement.mockResolvedValueOnce({
      announcement: rawItem,
      locales: ["en", "ja"],
    });

    await expect(
      getAnnouncement(tenantId, announcementId, "en")
    ).resolves.toEqual({
      ok: true,
      value: {
        body: "Body",
        createdAt: "2026-04-05T10:00:00Z",
        id: announcementId,
        linkUrl: "/series/S001",
        locale: "en",
        publishedLocales: ["en", "ja"],
        title: "Announcement",
      },
    });
    expect(mockGetAnnouncement).toHaveBeenCalledWith({
      announcementId,
      locale: "en",
      tenant: { tenantId },
    });
    expect(mockResolveAccessToken).not.toHaveBeenCalled();
  });

  it("names the translation it fell back to among the languages of the page", async () => {
    const { getAnnouncement } = await importAnnouncements();
    mockGetAnnouncement.mockResolvedValueOnce({
      announcement: { ...rawItem, locale: "ja" },
      locales: ["fr", "zh-Hans"],
    });

    // `fr` is no locale this build knows, and the served translation exists
    // even when the list left it out.
    await expect(
      getAnnouncement(tenantId, announcementId, "en")
    ).resolves.toMatchObject({
      ok: true,
      value: { locale: "ja", publishedLocales: ["zh-Hans", "ja"] },
    });
  });

  it("answers null for a missing announcement and for an id that cannot be one", async () => {
    const { getAnnouncement } = await importAnnouncements();
    mockGetAnnouncement.mockRejectedValueOnce(
      new ConnectError("announcement not found", Code.NotFound)
    );

    await expect(
      getAnnouncement(tenantId, announcementId, "en")
    ).resolves.toEqual({ ok: true, value: null });
    await expect(getAnnouncement(tenantId, "N001", "en")).resolves.toEqual({
      ok: true,
      value: null,
    });
    expect(mockGetAnnouncement).toHaveBeenCalledTimes(1);
  });

  it("reports a failed read as a value in the reader's language", async () => {
    const { getAnnouncement } = await importAnnouncements();
    mockGetAnnouncement.mockRejectedValueOnce(
      new ConnectError("handler panicked", Code.Internal)
    );

    await expect(
      getAnnouncement(tenantId, announcementId, "en")
    ).resolves.toEqual({
      message: "Could not load the announcement. Please try again later.",
      ok: false,
    });
  });
});

const notFoundError = () =>
  new ConnectError("announcement not found", Code.NotFound);

describe("web-storefront announcement page for a reader", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue("sid_001");
  });

  it("serves a public announcement from the shared read without asking with the session", async () => {
    const { getAnnouncementForReader } = await importAnnouncements();
    mockGetAnnouncement.mockResolvedValueOnce({
      announcement: rawItem,
      locales: ["en"],
    });

    await expect(
      getAnnouncementForReader(tenantId, announcementId, "en", true)
    ).resolves.toMatchObject({ ok: true, value: { id: announcementId } });
    expect(mockGetAnnouncement).toHaveBeenCalledTimes(1);
    expect(mockGetAnnouncement).toHaveBeenCalledWith({
      announcementId,
      locale: "en",
      tenant: { tenantId },
    });
    expect(mockResolveAccessToken).not.toHaveBeenCalled();
  });

  it("reads a targeted announcement again with the session when the shared read answers nothing", async () => {
    const { getAnnouncementForReader } = await importAnnouncements();
    mockGetAnnouncement
      .mockRejectedValueOnce(notFoundError())
      .mockResolvedValueOnce({
        announcement: { ...rawItem, isRead: true },
        locales: ["en", "ja"],
      });

    await expect(
      getAnnouncementForReader(tenantId, announcementId, "en", true)
    ).resolves.toEqual({
      ok: true,
      value: {
        body: "Body",
        createdAt: "2026-04-05T10:00:00Z",
        id: announcementId,
        isRead: true,
        linkUrl: "/series/S001",
        locale: "en",
        publishedLocales: ["en", "ja"],
        title: "Announcement",
      },
    });
    expect(mockGetAnnouncement).toHaveBeenNthCalledWith(1, {
      announcementId,
      locale: "en",
      tenant: { tenantId },
    });
    expect(mockGetAnnouncement).toHaveBeenNthCalledWith(
      2,
      { announcementId, locale: "en", tenant: { tenantId } },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("answers null to a visitor with no session without a second read", async () => {
    const { getAnnouncementForReader } = await importAnnouncements();
    mockGetAnnouncement.mockRejectedValueOnce(notFoundError());

    await expect(
      getAnnouncementForReader(tenantId, announcementId, "en", false)
    ).resolves.toEqual({ ok: true, value: null });
    expect(mockGetAnnouncement).toHaveBeenCalledTimes(1);
    expect(mockResolveAccessToken).not.toHaveBeenCalled();
  });

  it("answers null to a signed-in reader the announcement was not sent to", async () => {
    const { getAnnouncementForReader } = await importAnnouncements();
    mockGetAnnouncement
      .mockRejectedValueOnce(notFoundError())
      .mockRejectedValueOnce(notFoundError());

    await expect(
      getAnnouncementForReader(tenantId, announcementId, "en", true)
    ).resolves.toEqual({ ok: true, value: null });
    expect(mockGetAnnouncement).toHaveBeenCalledTimes(2);
  });

  it("reports a failed shared read without trying the reader's own", async () => {
    const { getAnnouncementForReader } = await importAnnouncements();
    mockGetAnnouncement.mockRejectedValueOnce(
      new ConnectError("handler panicked", Code.Internal)
    );

    await expect(
      getAnnouncementForReader(tenantId, announcementId, "en", true)
    ).resolves.toMatchObject({ ok: false });
    expect(mockGetAnnouncement).toHaveBeenCalledTimes(1);
  });

  it("reports an unreachable API on the reader's own read as a failure, not as a missing announcement", async () => {
    const { getAnnouncementForReader } = await importAnnouncements();
    mockGetAnnouncement
      .mockRejectedValueOnce(notFoundError())
      .mockRejectedValueOnce(
        new ConnectError("upstream is down", Code.Unavailable)
      );

    await expect(
      getAnnouncementForReader(tenantId, announcementId, "en", true)
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });

  it("throws a session the reader's own read rejects, so the page can send them to sign in", async () => {
    const { getAnnouncementForReader } = await importAnnouncements();
    mockGetAnnouncement
      .mockRejectedValueOnce(notFoundError())
      .mockRejectedValueOnce(
        new ConnectError("session expired", Code.Unauthenticated)
      );

    await expect(
      getAnnouncementForReader(tenantId, announcementId, "en", true)
    ).rejects.toSatisfy(isUnauthenticatedRpcError);
  });

  it("tags both reads with the announcements tag, so a mark-read reaches the page", async () => {
    const { getAnnouncementForReader } = await importAnnouncements();
    mockGetAnnouncement
      .mockRejectedValueOnce(notFoundError())
      .mockResolvedValueOnce({ announcement: rawItem, locales: ["en"] });

    await getAnnouncementForReader(tenantId, announcementId, "en", true);

    expect(vi.mocked(cacheTag).mock.calls).toEqual([
      [announcementsCacheTag(tenantId)],
      [announcementsCacheTag(tenantId)],
    ]);
  });
});

describe("web-storefront pinned announcement", () => {
  it("carries no session, so one entry answers every visitor of a tenant", async () => {
    const { getPinnedAnnouncement } = await importAnnouncements();
    mockGetPinnedAnnouncement.mockResolvedValueOnce({
      announcement: {
        body: "We will be down for an hour",
        createdAt: "2026-04-05T10:00:00Z",
        id: announcementId,
        isRead: false,
        linkUrl: "/pages/maintenance",
        locale: "ja",
        pinned: true,
        pinnedUntil: "2026-04-06T10:00:00Z",
        title: "Maintenance tonight",
      },
    });

    await expect(getPinnedAnnouncement(tenantId, "en")).resolves.toEqual({
      body: "We will be down for an hour",
      id: announcementId,
      linkUrl: "/pages/maintenance",
      locale: "ja",
      title: "Maintenance tonight",
    });
    expect(mockGetPinnedAnnouncement).toHaveBeenCalledWith({
      locale: "en",
      tenant: { tenantId },
    });
    expect(mockResolveAccessToken).not.toHaveBeenCalled();
    expect(vi.mocked(cacheTag)).toHaveBeenCalledExactlyOnceWith(
      pinnedAnnouncementCacheTag(tenantId)
    );
  });

  it("answers nothing when the tenant has nothing pinned", async () => {
    const { getPinnedAnnouncement } = await importAnnouncements();
    mockGetPinnedAnnouncement.mockResolvedValueOnce({});

    await expect(getPinnedAnnouncement(tenantId, "en")).resolves.toBeNull();
  });

  it("answers nothing when the read fails, so the band is simply not drawn", async () => {
    const { getPinnedAnnouncement } = await importAnnouncements();
    mockGetPinnedAnnouncement.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(getPinnedAnnouncement(tenantId, "en")).resolves.toBeNull();
  });

  it("reports an unexpected failure in the log rather than throwing", async () => {
    const { getPinnedAnnouncement } = await importAnnouncements();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failure = new ConnectError("handler panicked", Code.Internal);
    mockGetPinnedAnnouncement.mockRejectedValueOnce(failure);

    // The banner renders on every page, so a throw would take the site down;
    // and past the cache boundary the failure could no longer be classified.
    await expect(getPinnedAnnouncement(tenantId, "en")).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith(
      "[web-storefront] getPinnedAnnouncement failed",
      failure
    );
    warn.mockRestore();
  });

  it("asks for nothing when there is no tenant to ask about", async () => {
    const { getPinnedAnnouncement } = await importAnnouncements();

    await expect(getPinnedAnnouncement("  ", "en")).resolves.toBeNull();
    expect(mockGetPinnedAnnouncement).not.toHaveBeenCalled();
  });
});
