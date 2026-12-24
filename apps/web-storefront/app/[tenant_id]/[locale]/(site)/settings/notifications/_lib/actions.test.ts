import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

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

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/auth", () => ({
  updateNotificationSettings: mockUpdateNotificationSettings,
}));

vi.mock("#lib/auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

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

const notificationsPath = (notice: string): string =>
  `NEXT_REDIRECT:/settings/notifications?${new URLSearchParams({ notice }).toString()}`;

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
      notificationsPath("notification_preferences_updated")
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

  // A malformed tenant ID names no tenant to read the default locale of, so
  // the way back keeps the prefix of the form's language.
  it.each([
    [
      "a switch that submits a value other than on",
      { commentsEmailEnabled: "yes" },
      "/settings/notifications",
    ],
    [
      "a malformed tenant ID",
      { tenantId: "not-a-tenant" },
      "/en/settings/notifications",
    ],
  ])(
    "returns %s with the reason, before the session is read",
    async (_case, values, path) => {
      const { updateNotificationSettingsAction } = await importActions();

      await expect(
        updateNotificationSettingsAction(form(values))
      ).rejects.toThrow(
        `NEXT_REDIRECT:${path}?notice=notification_preferences_invalid`
      );
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockUpdateNotificationSettings).not.toHaveBeenCalled();
    }
  );

  it("returns settings the API refused with the reason", async () => {
    mockUpdateNotificationSettings.mockResolvedValueOnce(null);
    const { updateNotificationSettingsAction } = await importActions();

    await expect(updateNotificationSettingsAction(form())).rejects.toThrow(
      notificationsPath("notification_preferences_update_failed")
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

describe("a session the API turns away", () => {
  it("sends the reader to sign in and back to the screen", async () => {
    mockUpdateNotificationSettings.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);
    const { updateNotificationSettingsAction } = await importActions();

    await expect(updateNotificationSettingsAction(form())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fsettings%2Fnotifications&reason=session_revoked"
    );
    expect(mockWithPublicSessionReauth).toHaveBeenCalledExactlyOnceWith(
      "en",
      "/settings/notifications",
      expect.any(Function),
      tenantId
    );
  });
});
