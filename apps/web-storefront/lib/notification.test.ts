import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockCacheLife,
  mockCacheTag,
  mockCountUnreadNotificationsApi,
  mockListNotificationsApi,
  mockMarkAllNotificationsAsReadApi,
  mockMarkNotificationAsReadApi,
  mockResolveAccessToken,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCountUnreadNotificationsApi: vi.fn(),
  mockListNotificationsApi: vi.fn(),
  mockMarkAllNotificationsAsReadApi: vi.fn(),
  mockMarkNotificationAsReadApi: vi.fn(),
  mockResolveAccessToken: vi.fn(),
}));

vi.mock("./api-client", () => ({
  apiClient: {
    notification: {
      countUnreadNotifications: mockCountUnreadNotificationsApi,
      listNotifications: mockListNotificationsApi,
      markAllNotificationsAsRead: mockMarkAllNotificationsAsReadApi,
      markNotificationAsRead: mockMarkNotificationAsReadApi,
    },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./tenant", () => ({
  getTenantDisplayTimeZone: () => Promise.resolve("Asia/Tokyo"),
}));

const notification = (id: string, createdAt: string) => ({
  createdAt,
  id,
  isRead: false,
  notificationType: "episode_published",
  payload: JSON.stringify({
    episode_id: "EP01",
    episode_title: "Episode 1",
    series_id: "SR01",
    series_title: "Series A",
  }),
  readAt: "",
});

describe("notification lib", () => {
  beforeEach(() => {
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("session-token");
  });

  it("sends the token and the limit as they are, and answers the tokens of the response", async () => {
    mockListNotificationsApi.mockResolvedValue({
      nextToken: "next-page",
      notifications: [],
      previousToken: "previous-page",
    });

    const { listNotifications, notificationsCacheTag } =
      await import("./notification");

    const result = await listNotifications("TENANT001", {
      limit: 20,
      locale: "en",
      token: "current-page",
    });

    expect(mockListNotificationsApi).toHaveBeenCalledWith(
      {
        limit: 20,
        tenant: { tenantId: "TENANT001" },
        token: "current-page",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      nextToken: "next-page",
      ok: true,
      previousToken: "previous-page",
    });
    // The server adds notifications without this storefront, so a browser
    // asks again once its copy is a minute old; nothing drops the entry.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      notificationsCacheTag("TENANT001")
    );
  });

  it("asks for the first page of 20 when neither a token nor a limit is given", async () => {
    mockListNotificationsApi.mockResolvedValue({ notifications: [] });

    const { listNotifications } = await import("./notification");
    const result = await listNotifications("TENANT001", { locale: "en" });

    expect(mockListNotificationsApi).toHaveBeenCalledWith(
      {
        limit: 20,
        tenant: { tenantId: "TENANT001" },
        token: "",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      nextToken: "",
      ok: true,
      previousToken: "",
    });
  });

  it("builds the copy and the link from the kind and the payload", async () => {
    mockListNotificationsApi.mockResolvedValue({
      notifications: [notification("n1", "2026-04-04T00:00:00Z")],
    });

    const { listNotifications } = await import("./notification");
    const result = await listNotifications("TENANT001", { locale: "en" });

    expect(result.ok).toBe(true);
    expect(result.notifications).toEqual([
      {
        createdAt: "2026-04-04T00:00:00Z",
        description: "“Episode 1” (Series A) is now available.",
        href: "/series/SR01/episodes/EP01",
        id: "n1",
        isRead: false,
        notificationType: "episode_published",
        title: "A new episode has been published",
      },
    ]);
  });

  it("words a kind it does not know as a plain notification", async () => {
    mockListNotificationsApi.mockResolvedValue({
      notifications: [
        {
          createdAt: "2026-04-04T00:00:00Z",
          id: "n1",
          isRead: true,
          notificationType: "smtp_dead",
          payload: "{}",
          readAt: "2026-04-04T01:00:00Z",
        },
      ],
    });

    const { listNotifications } = await import("./notification");
    const result = await listNotifications("TENANT001", { locale: "en" });

    expect(result.notifications).toEqual([
      {
        createdAt: "2026-04-04T00:00:00Z",
        description: "No further details.",
        href: undefined,
        id: "n1",
        isRead: true,
        notificationType: "smtp_dead",
        title: "Notification",
      },
    ]);
  });

  it("keeps the server's order without sorting", async () => {
    mockListNotificationsApi.mockResolvedValue({
      notifications: [
        notification("n2", "2026-04-01T00:00:00Z"),
        notification("n1", "2026-06-01T00:00:00Z"),
      ],
    });

    const { listNotifications } = await import("./notification");
    const result = await listNotifications("TENANT001", { locale: "en" });

    expect(result.notifications.map((item) => item.id)).toEqual(["n2", "n1"]);
  });

  it("words a refused permission for the reader", async () => {
    mockListNotificationsApi.mockRejectedValue(
      new ConnectError("permission denied", Code.PermissionDenied)
    );

    const { listNotifications } = await import("./notification");
    const result = await listNotifications("TENANT001", { locale: "en" });

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      nextToken: "",
      notifications: [],
      ok: false,
      previousToken: "",
      requiresSignIn: false,
    });
  });

  it("asks a reader whose session was rejected to sign in", async () => {
    mockListNotificationsApi.mockRejectedValue(
      new ConnectError("unauthenticated", Code.Unauthenticated)
    );

    const { listNotifications } = await import("./notification");
    const result = await listNotifications("TENANT001", { locale: "en" });

    expect(result).toMatchObject({
      ok: false,
      requiresSignIn: true,
    });
  });

  it("does not ask the reader to sign in over a cursor the API refuses", async () => {
    mockListNotificationsApi.mockRejectedValue(
      new ConnectError("invalid cursor", Code.InvalidArgument)
    );

    const { listNotifications } = await import("./notification");

    const result = await listNotifications("TENANT001", {
      locale: "en",
      token: "djF8Znxh",
    });

    expect(result).toEqual({
      message: "The submitted values are invalid. Check them and try again.",
      nextToken: "",
      notifications: [],
      ok: false,
      previousToken: "",
      requiresSignIn: false,
    });
  });

  it("throws an error it cannot classify", async () => {
    mockListNotificationsApi.mockRejectedValue(
      new ConnectError("boom", Code.Internal)
    );

    const { listNotifications } = await import("./notification");

    await expect(
      listNotifications("TENANT001", { locale: "en" })
    ).rejects.toThrow();
  });

  it("asks a guest to sign in without calling the API", async () => {
    mockResolveAccessToken.mockResolvedValue("");

    const { listNotifications } = await import("./notification");

    const result = await listNotifications("TENANT001", {
      locale: "en",
      token: "current-page",
    });

    expect(mockListNotificationsApi).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      nextToken: "",
      notifications: [],
      ok: false,
      previousToken: "",
      requiresSignIn: true,
    });
  });

  it("answers how many notifications are unread", async () => {
    mockCountUnreadNotificationsApi.mockResolvedValue({ unreadCount: 3 });

    const { countUnreadNotifications, notificationsCacheTag } =
      await import("./notification");

    const result = await countUnreadNotifications("TENANT001", "en");

    expect(mockCountUnreadNotificationsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ ok: true, unreadCount: 3 });
    // The server adds notifications without this storefront, so a browser
    // asks again once its copy is a minute old; nothing drops the entry.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      notificationsCacheTag("TENANT001")
    );
  });

  it("answers a count of 0 beside the message when the unread count cannot be read", async () => {
    mockCountUnreadNotificationsApi.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { countUnreadNotifications } = await import("./notification");
    const result = await countUnreadNotifications("TENANT001", "en");

    expect(result).toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
      unreadCount: 0,
    });
  });

  it("rethrows an error it cannot classify from the unread count", async () => {
    mockCountUnreadNotificationsApi.mockRejectedValue(new Error("boom"));

    const { countUnreadNotifications } = await import("./notification");

    await expect(countUnreadNotifications("TENANT001", "en")).rejects.toThrow();
  });

  it("marks the notification it is given as read", async () => {
    mockMarkNotificationAsReadApi.mockResolvedValue({ marked: true });

    const { markNotificationAsRead } = await import("./notification");

    const result = await markNotificationAsRead({
      locale: "en",
      notificationId: "11111111-1111-4111-8111-111111111111",
      tenantId: "TENANT001",
    });

    expect(mockMarkNotificationAsReadApi).toHaveBeenCalledWith(
      {
        notificationId: "11111111-1111-4111-8111-111111111111",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ ok: true });
  });

  it("answers how many notifications it marked as read", async () => {
    mockMarkAllNotificationsAsReadApi.mockResolvedValue({ markedCount: 4 });

    const { markAllNotificationsAsRead } = await import("./notification");
    const result = await markAllNotificationsAsRead("TENANT001", "en");

    expect(result).toEqual({ markedCount: 4, ok: true });
  });

  it("returns the message of a refused permission when marking one notification as read", async () => {
    mockMarkNotificationAsReadApi.mockRejectedValue(
      new ConnectError("permission denied", Code.PermissionDenied)
    );

    const { markNotificationAsRead } = await import("./notification");

    const result = await markNotificationAsRead({
      locale: "en",
      notificationId: "11111111-1111-4111-8111-111111111111",
      tenantId: "TENANT001",
    });

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });

  it("rethrows an error it cannot classify when marking one notification as read", async () => {
    mockMarkNotificationAsReadApi.mockRejectedValue(new Error("boom"));

    const { markNotificationAsRead } = await import("./notification");

    await expect(
      markNotificationAsRead({
        locale: "en",
        notificationId: "11111111-1111-4111-8111-111111111111",
        tenantId: "TENANT001",
      })
    ).rejects.toThrow();
  });

  it("does not call the API to mark one notification as read without a session", async () => {
    mockResolveAccessToken.mockResolvedValue("");

    const { markNotificationAsRead } = await import("./notification");

    const result = await markNotificationAsRead({
      locale: "en",
      notificationId: "11111111-1111-4111-8111-111111111111",
      tenantId: "TENANT001",
    });

    expect(mockMarkNotificationAsReadApi).not.toHaveBeenCalled();
    expect(result).toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
  });

  it("returns the message of a refused permission when marking every notification as read", async () => {
    mockMarkAllNotificationsAsReadApi.mockRejectedValue(
      new ConnectError("permission denied", Code.PermissionDenied)
    );

    const { markAllNotificationsAsRead } = await import("./notification");
    const result = await markAllNotificationsAsRead("TENANT001", "en");

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });

  it("rethrows an error it cannot classify when marking every notification as read", async () => {
    mockMarkAllNotificationsAsReadApi.mockRejectedValue(new Error("boom"));

    const { markAllNotificationsAsRead } = await import("./notification");

    await expect(
      markAllNotificationsAsRead("TENANT001", "en")
    ).rejects.toThrow();
  });

  it("does not call the API to mark every notification as read without a session", async () => {
    mockResolveAccessToken.mockResolvedValue("");

    const { markAllNotificationsAsRead } = await import("./notification");
    const result = await markAllNotificationsAsRead("TENANT001", "en");

    expect(mockMarkAllNotificationsAsReadApi).not.toHaveBeenCalled();
    expect(result).toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
  });

  it("rethrows a session the API rejects when marking one notification as read", async () => {
    const error = new ConnectError("session expired", Code.Unauthenticated);
    mockMarkNotificationAsReadApi.mockRejectedValue(error);

    const { markNotificationAsRead } = await import("./notification");

    await expect(
      markNotificationAsRead({
        locale: "en",
        notificationId: "11111111-1111-4111-8111-111111111111",
        tenantId: "TENANT001",
      })
    ).rejects.toBe(error);
  });

  it("rethrows a session the API rejects when marking every notification as read", async () => {
    const error = new ConnectError("session expired", Code.Unauthenticated);
    mockMarkAllNotificationsAsReadApi.mockRejectedValue(error);

    const { markAllNotificationsAsRead } = await import("./notification");

    await expect(markAllNotificationsAsRead("TENANT001", "en")).rejects.toBe(
      error
    );
  });
});
