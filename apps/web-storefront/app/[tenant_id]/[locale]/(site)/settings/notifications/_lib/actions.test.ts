import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockRedirect,
  mockRequirePublicSession,
  mockUpdateNotificationSettings,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockRequirePublicSession: vi.fn(),
  mockUpdateNotificationSettings: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/auth", () => ({
  updateNotificationSettings: mockUpdateNotificationSettings,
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

vi.mock("#lib/tenant", () => ({
  getTenantDefaultLocale: () => "en",
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const accessToken = "session-token";

const loginRedirect =
  "NEXT_REDIRECT:/login?returnTo=%2Fsettings%2Fnotifications";

const preferences = {
  announcementsEmailEnabled: true,
  announcementsInboxEnabled: true,
  announcementsMobilePushEnabled: false,
  announcementsWebPushEnabled: false,
  commentsEmailEnabled: false,
  commentsInboxEnabled: true,
  followedCreatorsEmailEnabled: false,
  followedCreatorsInboxEnabled: true,
  followedCreatorsMobilePushEnabled: true,
  followedCreatorsWebPushEnabled: false,
  followedEpisodesEmailEnabled: true,
  followedEpisodesInboxEnabled: true,
  followedEpisodesMobilePushEnabled: false,
  followedEpisodesWebPushEnabled: true,
};

const form = (values: Record<string, string> = {}): FormData => {
  const data = new FormData();

  const switchedOn = Object.entries(preferences)
    .filter(([, enabled]) => enabled)
    .map(([name]): [string, string] => [name, "on"]);

  for (const [name, value] of Object.entries({
    locale: "en",
    tenantId,
    ...Object.fromEntries(switchedOn),
    ...values,
  })) {
    data.set(name, value);
  }

  return data;
};

const notificationsPath = (
  status: "success" | "error",
  message: string
): string =>
  `NEXT_REDIRECT:/settings/notifications?${new URLSearchParams({ message, status }).toString()}`;

const importActions = () => import("./actions");

beforeEach(() => {
  vi.clearAllMocks();
  mockRequirePublicSession.mockResolvedValue(accessToken);
  mockUpdateNotificationSettings.mockResolvedValue(preferences);
});

describe("updateNotificationSettingsAction", () => {
  it("saves every cell, reading a switch left out of the form as off, and returns with a confirmation", async () => {
    const { updateNotificationSettingsAction } = await importActions();

    await expect(updateNotificationSettingsAction(form())).rejects.toThrow(
      notificationsPath(
        "success",
        "Your notification settings have been updated."
      )
    );
    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/settings/notifications",
      tenantId
    );
    expect(mockUpdateNotificationSettings).toHaveBeenCalledWith(
      tenantId,
      preferences,
      accessToken
    );
  });

  it("sends a reader without a session to sign in before anything is saved", async () => {
    mockRequirePublicSession.mockRejectedValueOnce(new Error(loginRedirect));
    const { updateNotificationSettingsAction } = await importActions();

    await expect(updateNotificationSettingsAction(form())).rejects.toThrow(
      loginRedirect
    );
    expect(mockUpdateNotificationSettings).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a switch that submits a value other than on",
      { commentsEmailEnabled: "yes" },
      "That notification setting value is not valid.",
    ],
    [
      "a malformed tenant ID",
      { tenantId: "not-a-tenant" },
      "Tenant ID not found. Check the URL and try again.",
    ],
  ])(
    "returns %s with the reason, before the session is read",
    async (_case, values, message) => {
      const { updateNotificationSettingsAction } = await importActions();

      await expect(
        updateNotificationSettingsAction(form(values))
      ).rejects.toThrow(notificationsPath("error", message));
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockUpdateNotificationSettings).not.toHaveBeenCalled();
    }
  );

  it("returns settings the API refused with the reason", async () => {
    mockUpdateNotificationSettings.mockResolvedValueOnce(null);
    const { updateNotificationSettingsAction } = await importActions();

    await expect(updateNotificationSettingsAction(form())).rejects.toThrow(
      notificationsPath(
        "error",
        "Could not update your notification settings. Please try again later."
      )
    );
  });

  describe("a request from another origin", () => {
    it("is refused before anything is sent", async () => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );
      const { updateNotificationSettingsAction } = await importActions();

      await expect(updateNotificationSettingsAction(form())).rejects.toThrow(
        "cross-origin request"
      );
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockUpdateNotificationSettings).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });
});
