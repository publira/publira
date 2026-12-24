import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockGetAccessToken,
  mockUpdateTag,
  mockUpdateTenantCommunityLimitSettings,
  mockUpdateTenantRetentionSettings,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUpdateTenantCommunityLimitSettings: vi.fn(),
  mockUpdateTenantRetentionSettings: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/action-messages", () => ({
  getActionLocale: () => Promise.resolve("en"),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/tenant-community-limits", () => ({
  tenantCommunityLimitsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:community-limits`,
  updateTenantCommunityLimitSettings: mockUpdateTenantCommunityLimitSettings,
}));

vi.mock("#lib/tenant-retention-settings", () => ({
  tenantRetentionSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:retention-settings`,
  updateTenantRetentionSettings: mockUpdateTenantRetentionSettings,
}));

const TENANT_ID = "018f1010-0001-7000-8000-000000000001";

const tenantMissing =
  "The tenant ID could not be found. Check the URL and try again.";

const textFormData = (values: Record<string, string>): FormData => {
  const formData = new FormData();

  for (const [name, value] of Object.entries(values)) {
    formData.set(name, value);
  }

  return formData;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("updateTenantCommunityLimitsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("refuses a tenant ID posted as a file", async () => {
    const formData = textFormData({ revision: "7" });
    formData.set("tenant_id", new File([TENANT_ID], "tenant.txt"));

    const { updateTenantCommunityLimitsAction } = await import("./actions");

    await expect(
      updateTenantCommunityLimitsAction(null, formData)
    ).resolves.toEqual({
      message: tenantMissing,
      ok: false,
    });
    expect(mockUpdateTenantCommunityLimitSettings).not.toHaveBeenCalled();
  });

  // A group the screen left on the platform default disables its controls, and
  // a disabled control submits nothing — so an absent field is the tenant
  // clearing that override rather than a form that lost a value.
  it("saves only the groups the form submitted", async () => {
    mockUpdateTenantCommunityLimitSettings.mockResolvedValueOnce({ ok: true });

    const { updateTenantCommunityLimitsAction } = await import("./actions");

    const result = await updateTenantCommunityLimitsAction(
      null,
      textFormData({
        comment_post_per_day: "40",
        comment_post_per_minute: "2",
        revision: "7",
        tenant_id: TENANT_ID,
      })
    );

    expect(result).toEqual({
      message: "The community limits were saved.",
      ok: true,
    });
    expect(mockUpdateTenantCommunityLimitSettings).toHaveBeenCalledWith(
      {
        expectedRevision: 7n,
        overrides: {
          commentPost: { perDay: 40, perMinute: 2 },
          commentReport: undefined,
          contactMessagePerAccount: undefined,
          contactMessagePerClient: undefined,
          duplicateCommentWindowMinutes: undefined,
          episodeRating: undefined,
          notificationSettings: undefined,
          viewerPreferences: undefined,
        },
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:community-limits`
    );
  });

  it("refuses a group that submitted only one of its two values", async () => {
    const { updateTenantCommunityLimitsAction } = await import("./actions");

    const result = await updateTenantCommunityLimitsAction(
      null,
      textFormData({
        comment_post_per_minute: "2",
        revision: "7",
        tenant_id: TENANT_ID,
      })
    );

    expect(result?.ok).toBe(false);
    expect(mockUpdateTenantCommunityLimitSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a daily limit below the burst it is meant to bound", async () => {
    const { updateTenantCommunityLimitsAction } = await import("./actions");

    const result = await updateTenantCommunityLimitsAction(
      null,
      textFormData({
        comment_post_per_day: "1",
        comment_post_per_minute: "2",
        revision: "7",
        tenant_id: TENANT_ID,
      })
    );

    expect(result?.ok).toBe(false);
    expect(mockUpdateTenantCommunityLimitSettings).not.toHaveBeenCalled();
  });

  it("keeps a rejected save from clearing the cache tag", async () => {
    mockUpdateTenantCommunityLimitSettings.mockResolvedValueOnce({
      message: "Comment posting may not be looser than the platform limit.",
      ok: false,
    });

    const { updateTenantCommunityLimitsAction } = await import("./actions");

    const result = await updateTenantCommunityLimitsAction(
      null,
      textFormData({
        comment_post_per_day: "400",
        comment_post_per_minute: "50",
        revision: "7",
        tenant_id: TENANT_ID,
      })
    );

    expect(result).toEqual({
      message: "Comment posting may not be looser than the platform limit.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updateTenantRetentionSettingsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("refuses a tenant ID posted as a file", async () => {
    const formData = textFormData({ revision: "7" });
    formData.set("tenant_id", new File([TENANT_ID], "tenant.txt"));

    const { updateTenantRetentionSettingsAction } = await import("./actions");

    await expect(
      updateTenantRetentionSettingsAction(null, formData)
    ).resolves.toEqual({
      message: tenantMissing,
      ok: false,
    });
    expect(mockUpdateTenantRetentionSettings).not.toHaveBeenCalled();
  });

  it("saves only the periods the form submitted", async () => {
    mockUpdateTenantRetentionSettings.mockResolvedValueOnce({ ok: true });

    const { updateTenantRetentionSettingsAction } = await import("./actions");

    const result = await updateTenantRetentionSettingsAction(
      null,
      textFormData({
        revision: "0",
        tenant_id: TENANT_ID,
        withdrawn_comment_days: "30",
      })
    );

    expect(result).toEqual({
      message: "The retention periods were saved.",
      ok: true,
    });
    expect(mockUpdateTenantRetentionSettings).toHaveBeenCalledWith(
      {
        expectedRevision: 0n,
        overrides: {
          contentEventDays: undefined,
          dailyRankingSnapshotDays: undefined,
          weeklyRankingSnapshotDays: undefined,
          withdrawnCommentDays: 30,
        },
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:retention-settings`
    );
  });

  it("refuses a period outside the range the server accepts", async () => {
    const { updateTenantRetentionSettingsAction } = await import("./actions");

    const result = await updateTenantRetentionSettingsAction(
      null,
      textFormData({
        revision: "0",
        tenant_id: TENANT_ID,
        withdrawn_comment_days: "36501",
      })
    );

    expect(result?.ok).toBe(false);
    expect(mockUpdateTenantRetentionSettings).not.toHaveBeenCalled();
  });

  it("saves a content-event period at the lower bound", async () => {
    mockUpdateTenantRetentionSettings.mockResolvedValueOnce({ ok: true });

    const { updateTenantRetentionSettingsAction } = await import("./actions");

    const result = await updateTenantRetentionSettingsAction(
      null,
      textFormData({
        content_event_days: "30",
        revision: "0",
        tenant_id: TENANT_ID,
      })
    );

    expect(result?.ok).toBe(true);
    expect(mockUpdateTenantRetentionSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        overrides: expect.objectContaining({ contentEventDays: 30 }),
      }),
      "en"
    );
  });

  it("refuses a content-event period below the lower bound and says what it is", async () => {
    const { updateTenantRetentionSettingsAction } = await import("./actions");

    const result = await updateTenantRetentionSettingsAction(
      null,
      textFormData({
        content_event_days: "29",
        revision: "0",
        tenant_id: TENANT_ID,
      })
    );

    expect(result).toEqual({
      message:
        "Enter a whole number of days from 30 through 36500 for Content events. Recommendations and statistics are built from content events, so they are kept for at least 30 days.",
      ok: false,
    });
    expect(mockUpdateTenantRetentionSettings).not.toHaveBeenCalled();
  });

  it("refuses a form whose revision is not a number the server can compare", async () => {
    const { updateTenantRetentionSettingsAction } = await import("./actions");

    const result = await updateTenantRetentionSettingsAction(
      null,
      textFormData({
        revision: "",
        tenant_id: TENANT_ID,
        withdrawn_comment_days: "30",
      })
    );

    expect(result?.ok).toBe(false);
    expect(mockUpdateTenantRetentionSettings).not.toHaveBeenCalled();
  });
});

const expectNothingSent = () => {
  expect(mockUpdateTenantCommunityLimitSettings).not.toHaveBeenCalled();
  expect(mockUpdateTenantRetentionSettings).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const writes = [
    [
      "updateTenantCommunityLimitsAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantCommunityLimitsAction(
          null,
          textFormData({
            comment_post_per_day: "40",
            comment_post_per_minute: "2",
            revision: "7",
            tenant_id: TENANT_ID,
          })
        ),
    ],
    [
      "updateTenantRetentionSettingsAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantRetentionSettingsAction(
          null,
          textFormData({
            revision: "0",
            tenant_id: TENANT_ID,
            withdrawn_comment_days: "30",
          })
        ),
    ],
  ] as const;

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (_name, run) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(run(await import("./actions"))).rejects.toThrow(
        "cross-origin request"
      );

      expectNothingSent();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken);

      await expectSignInRedirect(run(await import("./actions")));

      expectNothingSent();
    }
  );
});
