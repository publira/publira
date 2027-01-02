import { beforeEach, describe, expect, it, vi } from "vitest";

import { endedSessionError } from "#lib/auth-session.testing";

import { markOpenedNotificationAsReadAction } from "./notification-actions";

const { mockAssertSameOrigin, mockMarkNotificationAsRead, mockUpdateTag } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockMarkNotificationAsRead: vi.fn(),
    mockUpdateTag: vi.fn(),
  }));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/server", () => ({
  after: (task: () => void) => {
    task();
  },
}));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./notification", () => ({
  markNotificationAsRead: mockMarkNotificationAsRead,
  notificationsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:notifications`,
}));

const notificationId = "11111111-1111-4111-8111-111111111111";
const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("markOpenedNotificationAsReadAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockMarkNotificationAsRead.mockResolvedValue({ ok: true });
  });

  it("marks the notification as read and updates the cache tag", async () => {
    await markOpenedNotificationAsReadAction(tenantId, "en", notificationId);

    expect(mockMarkNotificationAsRead).toHaveBeenCalledExactlyOnceWith({
      locale: "en",
      notificationId,
      tenantId,
    });
    expect(mockUpdateTag).toHaveBeenCalledExactlyOnceWith(
      `tenant:${tenantId}:notifications`
    );
  });

  it("refuses a notificationId that is not a UUID without calling the API", async () => {
    await markOpenedNotificationAsReadAction(tenantId, "en", "not-a-uuid");

    expect(mockMarkNotificationAsRead).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("logs a refused API call and leaves the cache tag alone", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    mockMarkNotificationAsRead.mockResolvedValueOnce({
      message: "Too many requests.",
      ok: false,
    });

    await markOpenedNotificationAsReadAction(tenantId, "en", notificationId);

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "[web-storefront] markNotificationAsRead failed",
      "Too many requests."
    );
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("ends without a redirect when the session has ended", async () => {
    mockMarkNotificationAsRead.mockRejectedValueOnce(endedSessionError());

    await expect(
      markOpenedNotificationAsReadAction(tenantId, "en", notificationId)
    ).resolves.toBeUndefined();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("rethrows an error that is not a refusal", async () => {
    mockMarkNotificationAsRead.mockRejectedValueOnce(new Error("bug"));

    await expect(
      markOpenedNotificationAsReadAction(tenantId, "en", notificationId)
    ).rejects.toThrow("bug");
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a request from another origin before anything is sent", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    await expect(
      markOpenedNotificationAsReadAction(tenantId, "en", notificationId)
    ).rejects.toThrow("cross-origin request");
    expect(mockMarkNotificationAsRead).not.toHaveBeenCalled();
  });
});
