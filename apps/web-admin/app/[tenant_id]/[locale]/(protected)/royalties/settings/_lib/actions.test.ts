import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const { mockAssertSameOrigin, mockGetAccessToken, mockUpdatePolicy } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockGetAccessToken: vi.fn(),
    mockUpdatePolicy: vi.fn(),
  }));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/royalties", () => ({
  updateRoyaltyClosePolicy: mockUpdatePolicy,
}));

const formData = (fields: Record<string, string>): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("updateRoyaltyCloseSettingsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("refuses automatic closing without a day", async () => {
    const { updateRoyaltyCloseSettingsAction } = await import("./actions");

    const result = await updateRoyaltyCloseSettingsAction(
      null,
      formData({ auto_close_day: "", close_mode: "automatic" })
    );

    expect(result).toEqual({
      fieldErrors: {
        auto_close_day:
          "Choose the day of the following month on which to close.",
      },
      message: expect.any(String),
      ok: false,
    });
    expect(mockUpdatePolicy).not.toHaveBeenCalled();
  });

  it("sends a write without a session to sign-in", async () => {
    await endSessionOnce(mockGetAccessToken);
    const { updateRoyaltyCloseSettingsAction } = await import("./actions");

    await expectSignInRedirect(
      updateRoyaltyCloseSettingsAction(
        null,
        formData({ auto_close_day: "5", close_mode: "automatic" })
      )
    );
    expect(mockUpdatePolicy).not.toHaveBeenCalled();
  });

  it("refuses a day no month is sure to have", async () => {
    const { updateRoyaltyCloseSettingsAction } = await import("./actions");

    const result = await updateRoyaltyCloseSettingsAction(
      null,
      formData({ auto_close_day: "29", close_mode: "automatic" })
    );

    expect(result?.ok).toBe(false);
    expect(mockUpdatePolicy).not.toHaveBeenCalled();
  });

  it("saves automatic closing with its day", async () => {
    const policy = {
      autoCloseDay: 5,
      automaticSince: "2026-09-21T00:00:00Z",
      closeMode: "automatic",
    };

    mockUpdatePolicy.mockResolvedValueOnce({ ok: true, policy });
    const { updateRoyaltyCloseSettingsAction } = await import("./actions");

    const result = await updateRoyaltyCloseSettingsAction(
      null,
      formData({ auto_close_day: "5", close_mode: "automatic" })
    );

    expect(result).toEqual({
      message: "The closing settings were saved.",
      ok: true,
    });
    expect(mockUpdatePolicy).toHaveBeenCalledWith(
      { autoCloseDay: 5, closeMode: "automatic", tenantId: TENANT_ID },
      "en"
    );
  });

  it("saves manual closing without a day", async () => {
    const policy = { automaticSince: "", closeMode: "manual" };
    mockUpdatePolicy.mockResolvedValueOnce({ ok: true, policy });
    const { updateRoyaltyCloseSettingsAction } = await import("./actions");

    const result = await updateRoyaltyCloseSettingsAction(
      null,
      formData({ close_mode: "manual" })
    );

    expect(result?.ok).toBe(true);
    expect(mockUpdatePolicy).toHaveBeenCalledWith(
      { autoCloseDay: undefined, closeMode: "manual", tenantId: TENANT_ID },
      "en"
    );
  });

  it("passes the API's refusal through", async () => {
    mockUpdatePolicy.mockResolvedValueOnce({
      message: "Could not save the closing settings. Please try again later.",
      ok: false,
    });
    const { updateRoyaltyCloseSettingsAction } = await import("./actions");

    const result = await updateRoyaltyCloseSettingsAction(
      null,
      formData({ close_mode: "manual" })
    );

    expect(result).toEqual({
      message: "Could not save the closing settings. Please try again later.",
      ok: false,
    });
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockAssertSameOrigin.mockRejectedValue(new Error("cross-origin request"));
  });

  it("refuses updateRoyaltyCloseSettingsAction before anything is sent", async () => {
    const { updateRoyaltyCloseSettingsAction } = await import("./actions");

    await expect(
      updateRoyaltyCloseSettingsAction(
        null,
        formData({ auto_close_day: "5", close_mode: "automatic" })
      )
    ).rejects.toThrow("cross-origin request");

    expect(mockUpdatePolicy).not.toHaveBeenCalled();
  });
});
