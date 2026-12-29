import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as NotificationModule from "./notification";

const {
  mockCacheLife,
  mockCacheTag,
  mockCountUnreadNotificationsApi,
  mockGetSessionId,
  mockListNotificationsApi,
  mockMarkAllNotificationsAsReadApi,
  mockMarkNotificationAsReadApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCountUnreadNotificationsApi: vi.fn(),
  mockGetSessionId: vi.fn(),
  mockListNotificationsApi: vi.fn(),
  mockMarkAllNotificationsAsReadApi: vi.fn(),
  mockMarkNotificationAsReadApi: vi.fn(),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetSessionId,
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
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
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
    mockGetSessionId.mockResolvedValue("session-token");
  });

  it("passes the cursor token and the limit through and returns the tokens of the response", async () => {
    mockListNotificationsApi.mockResolvedValue({
      nextToken: "next-page",
      notifications: [],
      previousToken: "previous-page",
    });

    const { listNotifications, notificationsCacheTag } =
      await import("./notification");

    const result = await listNotifications("TENANT001", "en", {
      limit: 20,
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
    // The server adds notifications without this console, so a browser asks
    // again once its copy is a minute old; nothing drops the entry.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      notificationsCacheTag("TENANT001")
    );
  });

  it("fetches the first page with an empty token and the default limit", async () => {
    mockListNotificationsApi.mockResolvedValue({ notifications: [] });

    const { listNotifications } = await import("./notification");
    const result = await listNotifications("TENANT001", "en", {});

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

  it("builds the wording and the link to show from the type and the payload", async () => {
    mockListNotificationsApi.mockResolvedValue({
      notifications: [notification("n1", "2026-04-04T00:00:00Z")],
    });

    const { listNotifications } = await import("./notification");
    const result = await listNotifications("TENANT001", "en", {});

    expect(result.ok).toBe(true);
    expect(result.notifications).toEqual([
      {
        createdAt: "2026-04-04T00:00:00Z",
        description: "“Episode 1” (Series A) was published.",
        href: "/series/SR01/episodes/EP01",
        id: "n1",
        isRead: false,
        notificationType: "episode_published",
        title: "An episode was published",
      },
    ]);
  });

  it("keeps an unknown type as generic", async () => {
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
    const result = await listNotifications("TENANT001", "en", {});

    expect(result.notifications).toEqual([
      {
        createdAt: "2026-04-04T00:00:00Z",
        description: "No further details are available.",
        href: undefined,
        id: "n1",
        isRead: true,
        notificationType: "smtp_dead",
        title: "Notification",
      },
    ]);
  });

  it("returns the keyset order of the server without re-sorting it", async () => {
    mockListNotificationsApi.mockResolvedValue({
      notifications: [
        notification("n2", "2026-04-01T00:00:00Z"),
        notification("n1", "2026-06-01T00:00:00Z"),
      ],
    });

    const { listNotifications } = await import("./notification");
    const result = await listNotifications("TENANT001", "en", {});

    expect(result.notifications.map((item) => item.id)).toEqual(["n2", "n1"]);
  });

  it("returns a legible message for a permission error", async () => {
    mockListNotificationsApi.mockRejectedValue(
      new ConnectError("tenant admin role required", Code.PermissionDenied)
    );

    const { listNotifications } = await import("./notification");
    const result = await listNotifications("TENANT001", "en", {});

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      nextToken: "",
      notifications: [],
      ok: false,
      previousToken: "",
      requiresSignIn: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("does not throw an unclassifiable error out of the cached function and rethrows it at the caller", async () => {
    mockListNotificationsApi.mockRejectedValue(
      new ConnectError("boom", Code.Internal)
    );

    const { listNotifications } = await import("./notification");

    await expect(listNotifications("TENANT001", "en", {})).rejects.toThrow();
  });

  it("returns a result with no token when there is no session", async () => {
    mockGetSessionId.mockResolvedValue("");

    const { listNotifications } = await import("./notification");

    const result = await listNotifications("TENANT001", "en", {
      token: "current-page",
    });

    expect(mockListNotificationsApi).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      nextToken: "",
      notifications: [],
      ok: false,
      previousToken: "",
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("returns the unread count", async () => {
    mockCountUnreadNotificationsApi.mockResolvedValue({ unreadCount: 3 });

    const { countUnreadNotifications, notificationsCacheTag } =
      await import("./notification");

    const result = await countUnreadNotifications("TENANT001", "en");

    expect(mockCountUnreadNotificationsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ ok: true, unreadCount: 3 });
    // The server adds notifications without this console, so a browser asks
    // again once its copy is a minute old; nothing drops the entry.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      notificationsCacheTag("TENANT001")
    );
  });

  it("returns an empty bell when the unread count cannot be fetched", async () => {
    mockCountUnreadNotificationsApi.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { countUnreadNotifications } = await import("./notification");
    const result = await countUnreadNotifications("TENANT001", "en");

    expect(result).toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
      requiresSignIn: false,
      unreadCount: 0,
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("returns an empty bell without calling the RPC when there is no session", async () => {
    mockGetSessionId.mockResolvedValue("");

    const { countUnreadNotifications } = await import("./notification");
    const result = await countUnreadNotifications("TENANT001", "en");

    expect(mockCountUnreadNotificationsApi).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: false,
      requiresSignIn: true,
      unreadCount: 0,
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("rethrows an unclassified error from the unread count at the caller as well", async () => {
    mockCountUnreadNotificationsApi.mockRejectedValue(new Error("boom"));

    const { countUnreadNotifications } = await import("./notification");

    await expect(countUnreadNotifications("TENANT001", "en")).rejects.toThrow();
  });

  it("passes the notification_id when marking one notification as read", async () => {
    mockMarkNotificationAsReadApi.mockResolvedValue({ marked: true });

    const { markNotificationAsRead } = await import("./notification");

    const result = await markNotificationAsRead(
      {
        notificationId: "11111111-1111-4111-8111-111111111111",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockMarkNotificationAsReadApi).toHaveBeenCalledWith(
      {
        notificationId: "11111111-1111-4111-8111-111111111111",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ ok: true });
  });

  it("returns how many notifications were marked as read", async () => {
    mockMarkAllNotificationsAsReadApi.mockResolvedValue({ markedCount: 4 });

    const { markAllNotificationsAsRead } = await import("./notification");
    const result = await markAllNotificationsAsRead("TENANT001", "en");

    expect(result).toEqual({ markedCount: 4, ok: true });
  });

  describe("a mark that cannot be saved", () => {
    const marks: [
      name: string,
      rpc: Mock,
      mark: (lib: typeof NotificationModule) => Promise<{ ok: boolean }>,
      failure: string,
    ][] = [
      [
        "markNotificationAsRead",
        mockMarkNotificationAsReadApi,
        (lib) =>
          lib.markNotificationAsRead(
            {
              notificationId: "11111111-1111-4111-8111-111111111111",
              tenantId: "TENANT001",
            },
            "en"
          ),
        "Could not mark the notification as read. Please try again later.",
      ],
      [
        "markAllNotificationsAsRead",
        mockMarkAllNotificationsAsReadApi,
        (lib) => lib.markAllNotificationsAsRead("TENANT001", "en"),
        "Could not mark every notification as read. Please try again later.",
      ],
    ];

    it.each(marks)(
      "%s answers a missing session without calling the API",
      async (_, rpc, mark) => {
        mockGetSessionId.mockResolvedValue("");

        await expect(mark(await import("./notification"))).resolves.toEqual({
          message: "Your session is no longer valid. Please sign in again.",
          ok: false,
        });
        expect(rpc).not.toHaveBeenCalled();
      }
    );

    it.each(marks)(
      "%s rethrows a session the API rejects",
      async (_, rpc, mark) => {
        const error = new ConnectError("session expired", Code.Unauthenticated);
        rpc.mockRejectedValueOnce(error);

        await expect(mark(await import("./notification"))).rejects.toBe(error);
      }
    );

    it.each(marks)(
      "%s words a refusal as its own failure",
      async (_, rpc, mark, failure) => {
        rpc.mockRejectedValueOnce(
          new ConnectError("refused", Code.FailedPrecondition)
        );

        await expect(mark(await import("./notification"))).resolves.toEqual({
          message: failure,
          ok: false,
        });
      }
    );
  });
});
