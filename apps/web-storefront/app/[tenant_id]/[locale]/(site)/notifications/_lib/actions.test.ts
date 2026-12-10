import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockMarkAllNotificationsAsRead,
  mockMarkNotificationAsRead,
  mockRequirePublicSession,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockMarkAllNotificationsAsRead: vi.fn(),
  mockMarkNotificationAsRead: vi.fn(),
  mockRequirePublicSession: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/notification", () => ({
  markAllNotificationsAsRead: mockMarkAllNotificationsAsRead,
  markNotificationAsRead: mockMarkNotificationAsRead,
  notificationsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:notifications`,
}));

vi.mock("#lib/auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: <Result>(
    _locale: string,
    _returnTo: string,
    run: () => Promise<Result>
  ) => run(),
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

const formData = (values: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries(values)) {
    data.set(name, value);
  }

  return data;
};

const notificationId = "11111111-1111-4111-8111-111111111111";
const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("notification actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockRequirePublicSession.mockResolvedValue("session-token");
  });

  it("Update the cache tag when a single item is successfully read", async () => {
    mockMarkNotificationAsRead.mockResolvedValueOnce({ ok: true });

    const { markNotificationAsReadAction } = await import("./actions");

    const result = await markNotificationAsReadAction(
      null,
      formData({
        locale: "en",
        notificationId,
        tenantId,
      })
    );

    expect(result).toEqual({ message: "", ok: true });
    expect(mockMarkNotificationAsRead).toHaveBeenCalledWith({
      locale: "en",
      notificationId,
      tenantId,
    });
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/notifications",
      tenantId
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${tenantId}:notifications`
    );
  });

  it("Invalid notificationId will not call API", async () => {
    const { markNotificationAsReadAction } = await import("./actions");

    const result = await markNotificationAsReadAction(
      null,
      formData({
        locale: "en",
        notificationId: "not-a-uuid",
        tenantId,
      })
    );

    expect(result).toEqual({
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockMarkNotificationAsRead).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("If all items are successfully read, update the cache tag.", async () => {
    mockMarkAllNotificationsAsRead.mockResolvedValueOnce({
      markedCount: 2,
      ok: true,
    });

    const { markAllNotificationsAsReadAction } = await import("./actions");

    const result = await markAllNotificationsAsReadAction(
      null,
      formData({ locale: "en", tenantId })
    );

    expect(result).toEqual({ message: "", ok: true });
    expect(mockMarkAllNotificationsAsRead).toHaveBeenCalledWith(tenantId, "en");
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/notifications",
      tenantId
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${tenantId}:notifications`
    );
  });

  it("If the API rejects, return a message and do not update the tag.", async () => {
    mockMarkAllNotificationsAsRead.mockResolvedValueOnce({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });

    const { markAllNotificationsAsReadAction } = await import("./actions");

    const result = await markAllNotificationsAsReadAction(
      null,
      formData({ locale: "en", tenantId })
    );

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockRequirePublicSession.mockResolvedValue("session-token");
    mockMarkNotificationAsRead.mockResolvedValue({ ok: true });
    mockMarkAllNotificationsAsRead.mockResolvedValue({
      markedCount: 2,
      ok: true,
    });
  });

  it.each([
    [
      "markNotificationAsReadAction",
      async () => {
        const { markNotificationAsReadAction } = await import("./actions");

        return markNotificationAsReadAction(
          null,
          formData({ locale: "en", notificationId, tenantId })
        );
      },
    ],
    [
      "markAllNotificationsAsReadAction",
      async () => {
        const { markAllNotificationsAsReadAction } = await import("./actions");

        return markAllNotificationsAsReadAction(
          null,
          formData({ locale: "en", tenantId })
        );
      },
    ],
  ])("%s is refused before anything is sent", async (_name, run) => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    await expect(run()).rejects.toThrow("cross-origin request");
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockMarkNotificationAsRead).not.toHaveBeenCalled();
    expect(mockMarkAllNotificationsAsRead).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});
