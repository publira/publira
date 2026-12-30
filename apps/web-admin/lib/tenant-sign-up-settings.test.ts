import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { settingsFieldViolation } from "./settings-error.test-helpers";

const { mockVerifyAdminPageSession } = vi.hoisted(() => ({
  mockVerifyAdminPageSession: vi.fn(() =>
    Promise.resolve({ locale: "en" as const, tenantId: "TENANT001" })
  ),
}));

vi.mock("./admin-page-session", () => ({
  verifyAdminPageSession: mockVerifyAdminPageSession,
}));

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockGetTenantSignUpSettingsApi,
  mockUpdateTenantSignUpSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantSignUpSettingsApi: vi.fn(),
  mockUpdateTenantSignUpSettingsApi: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    tenantSettings: {
      getTenantSignUpSettings: mockGetTenantSignUpSettingsApi,
      updateTenantSignUpSettings: mockUpdateTenantSignUpSettingsApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const failedReadCacheLife = { expire: 0, revalidate: 0, stale: 0 };

describe("tenant-sign-up-settings", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("returns the saved settings of the tenant on a successful fetch", async () => {
    mockGetTenantSignUpSettingsApi.mockResolvedValueOnce({
      settings: { closedMessage: "Back in spring.", signUpOpen: false },
    });

    const { getTenantSignUpSettings } =
      await import("./tenant-sign-up-settings");

    await expect(getTenantSignUpSettings()).resolves.toEqual({
      ok: true,
      settings: { closedMessage: "Back in spring.", signUpOpen: false },
    });
    expect(mockGetTenantSignUpSettingsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:sign-up-settings"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("confirms the operator of the screen's tenant before getTenantSignUpSettings reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getTenantSignUpSettings } =
      await import("./tenant-sign-up-settings");

    await expect(getTenantSignUpSettings()).rejects.toBe(redirect);
    expect(mockGetTenantSignUpSettingsApi).not.toHaveBeenCalled();
  });

  it("treats a response without settings as a failed read rather than as open", async () => {
    mockGetTenantSignUpSettingsApi.mockResolvedValueOnce({});

    const { getTenantSignUpSettings } =
      await import("./tenant-sign-up-settings");

    await expect(getTenantSignUpSettings()).resolves.toEqual({
      message: "Could not load the sign-up settings. Please try again later.",
      ok: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith(failedReadCacheLife);
  });

  it("reports a failed read without naming saved settings and drops the cache entry", async () => {
    mockGetTenantSignUpSettingsApi.mockRejectedValueOnce(
      new ConnectError("tenant unavailable", Code.Unavailable)
    );

    const { getTenantSignUpSettings } =
      await import("./tenant-sign-up-settings");

    const result = await getTenantSignUpSettings();

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("settings");
    expect(mockCacheLife).toHaveBeenCalledWith(failedReadCacheLife);
  });

  it("writes both fields and answers what the server stored", async () => {
    mockUpdateTenantSignUpSettingsApi.mockResolvedValueOnce({
      settings: { closedMessage: "Back in spring.", signUpOpen: false },
    });

    const { updateTenantSignUpSettings } =
      await import("./tenant-sign-up-settings");

    await expect(
      updateTenantSignUpSettings(
        {
          closedMessage: "Back in spring.",
          signUpOpen: false,
          tenantId: "TENANT001",
        },
        "en"
      )
    ).resolves.toEqual({
      ok: true,
      settings: { closedMessage: "Back in spring.", signUpOpen: false },
    });
    expect(mockUpdateTenantSignUpSettingsApi).toHaveBeenCalledWith(
      {
        settings: { closedMessage: "Back in spring.", signUpOpen: false },
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("words a save the server refused", async () => {
    mockUpdateTenantSignUpSettingsApi.mockRejectedValueOnce(
      new ConnectError("denied", Code.PermissionDenied)
    );

    const { updateTenantSignUpSettings } =
      await import("./tenant-sign-up-settings");

    const result = await updateTenantSignUpSettings(
      { closedMessage: "", signUpOpen: true, tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });

  it("words a refused closed message for its field", async () => {
    mockUpdateTenantSignUpSettingsApi.mockRejectedValueOnce(
      settingsFieldViolation("settings.closed_message")
    );

    const { updateTenantSignUpSettings } =
      await import("./tenant-sign-up-settings");

    const message = "Keep the message to 1,000 characters or fewer.";

    await expect(
      updateTenantSignUpSettings(
        {
          closedMessage: "Back in spring.",
          signUpOpen: false,
          tenantId: "TENANT001",
        },
        "en"
      )
    ).resolves.toEqual({ message, closedMessageError: message, ok: false });
  });

  it("reports a save answered without settings as failed", async () => {
    mockUpdateTenantSignUpSettingsApi.mockResolvedValueOnce({});

    const { updateTenantSignUpSettings } =
      await import("./tenant-sign-up-settings");

    await expect(
      updateTenantSignUpSettings(
        { closedMessage: "", signUpOpen: true, tenantId: "TENANT001" },
        "en"
      )
    ).resolves.toEqual({
      message: "Could not save the sign-up settings. Please try again later.",
      ok: false,
    });
  });

  it("refuses a save without a session before calling the API", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { updateTenantSignUpSettings } =
      await import("./tenant-sign-up-settings");

    await expect(
      updateTenantSignUpSettings(
        { closedMessage: "", signUpOpen: true, tenantId: "TENANT001" },
        "en"
      )
    ).resolves.toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
    expect(mockUpdateTenantSignUpSettingsApi).not.toHaveBeenCalled();
  });
});
