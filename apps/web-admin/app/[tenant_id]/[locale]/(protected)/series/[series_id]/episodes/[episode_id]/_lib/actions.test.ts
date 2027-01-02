import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type * as AuthSessionModule from "#lib/auth-session";
import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockApproveEpisode,
  mockAssertSameOrigin,
  mockCreateEpisodeCampaignPrice,
  mockCreateEpisodeFreeWindow,
  mockDeleteEpisode,
  mockDeleteEpisodeCampaignPrice,
  mockDeleteEpisodeEyeCatchImage,
  mockDeleteEpisodeFreeWindow,
  mockDeleteEpisodeImage,
  mockDeleteEpisodeTranslation,
  mockGetAccessToken,
  mockGetEpisode,
  mockReadTenantTimeZone,
  mockRedirect,
  mockRenewEpisodeImageUrls,
  mockReorderEpisodeImages,
  mockReplaceEpisodeCredits,
  mockReturnEpisode,
  mockSubmitEpisodeForReview,
  mockUpdateEpisodeAvailability,
  mockUpdateEpisodeLayout,
  mockUpdateEpisodePricing,
  mockUpdateEpisodePublishSchedule,
  mockUpdateEpisodePurchaseAvailability,
  mockUpdateEpisodeTitle,
  mockUpdateTag,
  mockUploadEpisodeEyeCatchAspectImage,
  mockUploadEpisodeEyeCatchImage,
  mockVerifyAdminSession,
  mockWithReviewReopened,
} = vi.hoisted(() => ({
  mockApproveEpisode: vi.fn(),
  mockAssertSameOrigin: vi.fn(),
  mockCreateEpisodeCampaignPrice: vi.fn(),
  mockCreateEpisodeFreeWindow: vi.fn(),
  mockDeleteEpisode: vi.fn(),
  mockDeleteEpisodeCampaignPrice: vi.fn(),
  mockDeleteEpisodeEyeCatchImage: vi.fn(),
  mockDeleteEpisodeFreeWindow: vi.fn(),
  mockDeleteEpisodeImage: vi.fn(),
  mockDeleteEpisodeTranslation: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetEpisode: vi.fn(),
  mockReadTenantTimeZone: vi.fn(),
  mockRedirect: vi.fn(),
  mockRenewEpisodeImageUrls: vi.fn(),
  mockReorderEpisodeImages: vi.fn(),
  mockReplaceEpisodeCredits: vi.fn(),
  mockReturnEpisode: vi.fn(),
  mockSubmitEpisodeForReview: vi.fn(),
  mockUpdateEpisodeAvailability: vi.fn(),
  mockUpdateEpisodeLayout: vi.fn(),
  mockUpdateEpisodePricing: vi.fn(),
  mockUpdateEpisodePublishSchedule: vi.fn(),
  mockUpdateEpisodePurchaseAvailability: vi.fn(),
  mockUpdateEpisodeTitle: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUploadEpisodeEyeCatchAspectImage: vi.fn(),
  mockUploadEpisodeEyeCatchImage: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
  mockWithReviewReopened: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/public-api", () => ({
  getTenantCurrency: () => Promise.resolve("JPY"),
}));

vi.mock("#lib/dashboard", () => ({
  tenantDashboardCacheTag: (tenantId: string) => `tenant:${tenantId}:dashboard`,
}));

vi.mock("#lib/auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthSessionModule>()),
  verifyAdminSession: mockVerifyAdminSession,
}));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/access-ticket", () => ({
  accessTicketsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:access-tickets`,
}));

vi.mock("#lib/purchase", () => ({
  purchasesCacheTag: (tenantId: string) => `tenant:${tenantId}:purchases`,
}));

vi.mock("#lib/promotion-code", () => ({
  promotionCodesCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:promotion-codes`,
}));

vi.mock("#lib/volume", () => ({
  volumesCacheTag: (tenantId: string, seriesId: string) =>
    `tenant:${tenantId}:volumes:${seriesId}`,
}));

vi.mock("#lib/episode", () => ({
  deleteEpisode: mockDeleteEpisode,
  deleteEpisodeEyeCatchImage: mockDeleteEpisodeEyeCatchImage,
  deleteEpisodeImage: mockDeleteEpisodeImage,
  deleteEpisodeTranslation: mockDeleteEpisodeTranslation,
  episodeCacheTag: (tenantId: string, episodeId: string) =>
    `tenant:${tenantId}:episodes:${episodeId}`,
  episodesCacheTag: (tenantId: string) => `tenant:${tenantId}:episodes`,
  getEpisodeForTenant: mockGetEpisode,
  renewEpisodeImageUrls: mockRenewEpisodeImageUrls,
  reorderEpisodeImages: mockReorderEpisodeImages,
  replaceEpisodeCredits: mockReplaceEpisodeCredits,
  updateEpisodeAvailability: mockUpdateEpisodeAvailability,
  updateEpisodeLayout: mockUpdateEpisodeLayout,
  updateEpisodePricing: mockUpdateEpisodePricing,
  updateEpisodePublishSchedule: mockUpdateEpisodePublishSchedule,
  updateEpisodePurchaseAvailability: mockUpdateEpisodePurchaseAvailability,
  updateEpisodeTitle: mockUpdateEpisodeTitle,
  uploadEpisodeEyeCatchAspectImage: mockUploadEpisodeEyeCatchAspectImage,
  uploadEpisodeEyeCatchImage: mockUploadEpisodeEyeCatchImage,
}));

vi.mock("#lib/episode-campaign-price", () => ({
  createEpisodeCampaignPrice: mockCreateEpisodeCampaignPrice,
  deleteEpisodeCampaignPrice: mockDeleteEpisodeCampaignPrice,
  episodeCampaignPricesCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:episode-campaign-prices`,
}));

vi.mock("#lib/episode-review", () => ({
  approveEpisode: mockApproveEpisode,
  returnEpisode: mockReturnEpisode,
  submitEpisodeForReview: mockSubmitEpisodeForReview,
  withReviewReopened: mockWithReviewReopened,
}));

vi.mock("#lib/episode-free-window", () => ({
  createEpisodeFreeWindow: mockCreateEpisodeFreeWindow,
  deleteEpisodeFreeWindow: mockDeleteEpisodeFreeWindow,
  episodeFreeWindowsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:episode-free-windows`,
}));

vi.mock("#lib/tenant-timezone", () => ({
  readTenantTimeZone: mockReadTenantTimeZone,
}));

const layoutFormData = (fields: Record<string, string>) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("series_public_id", "SeedSERSAAA1");
  formData.set("episode_public_id", "SeedEPSDAAA1");
  formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

const creatorCredits = [
  {
    creatorId: "018f0e6a-1000-7000-8000-000000000001",
    roleId: "018f0e6a-2000-7000-8000-000000000001",
    shareBps: 3333,
  },
  {
    creatorId: "018f0e6a-1000-7000-8000-000000000002",
    roleId: "018f0e6a-2000-7000-8000-000000000001",
    shareBps: 10_000,
  },
];

/** What the saves that can take an approval back answer, and whether they did. */
const answerReviewReopened = (reviewReopened: boolean) => {
  mockWithReviewReopened.mockImplementation(
    async (
      _target: { episodeId: string; tenantId: string },
      save: () => Promise<object>
    ) => ({
      ...(await save()),
      reviewReopened,
    })
  );
};

/** The moment every test in this file runs at. */
const NOW = "2026-03-01T00:00:00Z";
const STARTS_AT = "2026-03-01T01:00:00Z";
const ENDS_AT = "2026-03-02T01:00:00Z";

const deleteFormData = (freeWindowId: string) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
  formData.set("free_window_id", freeWindowId);

  return formData;
};

const campaignFormData = (fields: Record<string, string>) =>
  layoutFormData({
    ends_at: ENDS_AT,
    price: "300",
    price_currency: "JPY",
    starts_at: STARTS_AT,
    ...fields,
  });

const deleteCampaignPriceFormData = (campaignPriceId: string) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
  formData.set("campaign_price_id", campaignPriceId);

  return formData;
};

const deleteImageFormData = (imageId: string) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
  formData.set("image_id", imageId);

  return formData;
};

const importActions = async () => ({
  ...(await import("./availability-actions")),
  ...(await import("./campaign-price-actions")),
  ...(await import("./credits-actions")),
  ...(await import("./delete-actions")),
  ...(await import("./eye-catch-actions")),
  ...(await import("./free-window-actions")),
  ...(await import("./image-actions")),
  ...(await import("./layout-actions")),
  ...(await import("./pricing-actions")),
  ...(await import("./review-actions")),
  ...(await import("./schedule-actions")),
  ...(await import("./title-actions")),
});

type Actions = Awaited<ReturnType<typeof importActions>>;

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await importActions();
});

// Only the clock is faked, so what waits on a real timer still runs.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(Temporal.Instant.from(NOW).epochMilliseconds);
  answerReviewReopened(false);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("episode actions", () => {
  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("UTC");
    // `withAdminSessionReauth` resolves the session before the mutation runs;
    // without a token every Action under test would redirect to /login.
    mockGetAccessToken.mockResolvedValue("session-token");
    // The episode the form's URL names is the one its internal ID addresses.
    mockGetEpisode.mockResolvedValue({
      episode: {
        id: "018f0e6a-4000-7000-8000-000000000001",
        publicId: "SeedEPSDAAA1",
        reviewState: "",
        status: "draft",
      },
      ok: true,
    });
  });

  it("updating the layout sends the page the episode states as an index", async () => {
    mockUpdateEpisodeLayout.mockResolvedValueOnce({ ok: true });

    const { updateEpisodeLayoutAction } = await import("./layout-actions");
    await updateEpisodeLayoutAction(
      null,
      layoutFormData({
        reading_direction: "ltr",
        spread_start_page: "1",
        spread_start_source: "episode",
      })
    );

    expect(mockUpdateEpisodeLayout).toHaveBeenCalledWith(
      {
        episodeId: "018f0e6a-4000-7000-8000-000000000001",
        readingDirection: "ltr",
        spreadStartIndex: 0,
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?layout_updated=1"
    );
  });

  // A page left in the field from before the operator switched back to the
  // series must not become an override.
  it("updating the layout sends no override for values that follow the series", async () => {
    mockUpdateEpisodeLayout.mockResolvedValueOnce({ ok: true });

    const { updateEpisodeLayoutAction } = await import("./layout-actions");
    await updateEpisodeLayoutAction(
      null,
      layoutFormData({
        reading_direction: "",
        spread_start_page: "3",
        spread_start_source: "series",
      })
    );

    expect(mockUpdateEpisodeLayout).toHaveBeenCalledWith(
      {
        episodeId: "018f0e6a-4000-7000-8000-000000000001",
        readingDirection: "",
        spreadStartIndex: undefined,
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it("updating the layout refuses a direction the form could not have offered", async () => {
    const { updateEpisodeLayoutAction } = await import("./layout-actions");

    const result = await updateEpisodeLayoutAction(
      null,
      layoutFormData({
        reading_direction: "ttb",
        spread_start_source: "series",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        reading_direction: "Select a reading direction, or follow the series.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateEpisodeLayout).not.toHaveBeenCalled();
  });

  it.each(["", "0", "2.5"])(
    "updating the layout refuses %j as the page spreads start at",
    async (page) => {
      const { updateEpisodeLayoutAction } = await import("./layout-actions");

      const result = await updateEpisodeLayoutAction(
        null,
        layoutFormData({
          reading_direction: "",
          spread_start_page: page,
          spread_start_source: "episode",
        })
      );

      expect(result).toEqual({
        fieldErrors: {
          spread_start_page:
            "Enter the page spreads start at as a whole number of 1 or more.",
        },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockUpdateEpisodeLayout).not.toHaveBeenCalled();
    }
  );

  it("updating the layout shows the refusal the server gave", async () => {
    mockUpdateEpisodeLayout.mockResolvedValueOnce({
      message:
        "Spreads cannot start past the episode's last page. Choose one of its pages.",
      ok: false,
    });

    const { updateEpisodeLayoutAction } = await import("./layout-actions");

    const result = await updateEpisodeLayoutAction(
      null,
      layoutFormData({
        reading_direction: "",
        spread_start_page: "40",
        spread_start_source: "episode",
      })
    );

    expect(result).toEqual({
      message:
        "Spreads cannot start past the episode's last page. Choose one of its pages.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("updating the availability sends the surfaces the episode states", async () => {
    mockUpdateEpisodeAvailability.mockResolvedValueOnce({
      availability: "app",
      ok: true,
    });

    const { updateEpisodeAvailabilityAction } =
      await import("./availability-actions");

    await updateEpisodeAvailabilityAction(
      null,
      layoutFormData({ availability: "app" })
    );

    expect(mockUpdateEpisodeAvailability).toHaveBeenCalledWith(
      {
        availability: "app",
        episodeId: "018f0e6a-4000-7000-8000-000000000001",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?availability_updated=1"
    );
  });

  // The empty value is what returns an overridden episode to its series, so a
  // later change to the series reaches it again.
  it("updating the availability sends the empty value to follow the series", async () => {
    mockUpdateEpisodeAvailability.mockResolvedValueOnce({
      availability: "",
      ok: true,
    });

    const { updateEpisodeAvailabilityAction } =
      await import("./availability-actions");

    await updateEpisodeAvailabilityAction(
      null,
      layoutFormData({ availability: "" })
    );

    expect(mockUpdateEpisodeAvailability).toHaveBeenCalledWith(
      expect.objectContaining({ availability: "" }),
      "en"
    );
  });

  it("updating the availability refuses surfaces the form could not have offered", async () => {
    const { updateEpisodeAvailabilityAction } =
      await import("./availability-actions");

    const result = await updateEpisodeAvailabilityAction(
      null,
      layoutFormData({ availability: "everywhere" })
    );

    expect(result).toEqual({
      message: "Choose where the episode is shown, or follow the series.",
      ok: false,
    });
    expect(mockUpdateEpisodeAvailability).not.toHaveBeenCalled();
  });

  it("updating the availability shows the failure the API reported", async () => {
    mockUpdateEpisodeAvailability.mockResolvedValueOnce({
      message:
        "Could not update where the episode is shown. Please try again later.",
      ok: false,
    });

    const { updateEpisodeAvailabilityAction } =
      await import("./availability-actions");

    const result = await updateEpisodeAvailabilityAction(
      null,
      layoutFormData({ availability: "web" })
    );

    expect(result).toEqual({
      message:
        "Could not update where the episode is shown. Please try again later.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("updating where it is sold sends the value the episode states", async () => {
    mockUpdateEpisodePurchaseAvailability.mockResolvedValueOnce({
      ok: true,
      purchaseAvailability: "app",
    });

    const { updateEpisodePurchaseAvailabilityAction } =
      await import("./availability-actions");

    await updateEpisodePurchaseAvailabilityAction(
      null,
      layoutFormData({ purchase_availability: "app" })
    );

    expect(mockUpdateEpisodePurchaseAvailability).toHaveBeenCalledWith(
      {
        episodeId: "018f0e6a-4000-7000-8000-000000000001",
        purchaseAvailability: "app",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?purchase_availability_updated=1"
    );
  });

  // The empty value is what returns an overridden episode to its series, so a
  // later change to the series or the tenant default reaches it again.
  it("updating where it is sold sends the empty value to follow the series", async () => {
    mockUpdateEpisodePurchaseAvailability.mockResolvedValueOnce({
      ok: true,
      purchaseAvailability: "",
    });

    const { updateEpisodePurchaseAvailabilityAction } =
      await import("./availability-actions");

    await updateEpisodePurchaseAvailabilityAction(
      null,
      layoutFormData({ purchase_availability: "" })
    );

    expect(mockUpdateEpisodePurchaseAvailability).toHaveBeenCalledWith(
      expect.objectContaining({ purchaseAvailability: "" }),
      "en"
    );
  });

  it("updating where it is sold refuses a value the form could not have offered", async () => {
    const { updateEpisodePurchaseAvailabilityAction } =
      await import("./availability-actions");

    const result = await updateEpisodePurchaseAvailabilityAction(
      null,
      layoutFormData({ purchase_availability: "everywhere" })
    );

    expect(result).toEqual({
      message: "Choose where the episode is sold, or follow the series.",
      ok: false,
    });
    expect(mockUpdateEpisodePurchaseAvailability).not.toHaveBeenCalled();
  });

  it("updating where it is sold shows the failure the API reported", async () => {
    mockUpdateEpisodePurchaseAvailability.mockResolvedValueOnce({
      message:
        "Could not update where the episode is sold. Please try again later.",
      ok: false,
    });

    const { updateEpisodePurchaseAvailabilityAction } =
      await import("./availability-actions");

    const result = await updateEpisodePurchaseAvailabilityAction(
      null,
      layoutFormData({ purchase_availability: "web" })
    );

    expect(result).toEqual({
      message:
        "Could not update where the episode is sold. Please try again later.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("updating the publish schedule is refused when the tenant ID is missing", async () => {
    const { updateEpisodeScheduleAction } = await import("./schedule-actions");
    const formData = new FormData();
    formData.set("series_public_id", "SeedSERSAAA1");
    formData.set("episode_public_id", "SeedEPSDAAA1");
    formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
    formData.set("publish_at", "2026-06-01T10:00:00Z");

    await expect(updateEpisodeScheduleAction(null, formData)).rejects.toThrow(
      "tenant_id is missing or is not a tenant id"
    );
    expect(mockUpdateEpisodePublishSchedule).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("updating the publish schedule returns an error when publish_at is malformed", async () => {
    const { updateEpisodeScheduleAction } = await import("./schedule-actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_public_id", "SeedSERSAAA1");
    formData.set("episode_public_id", "SeedEPSDAAA1");
    formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
    formData.set("publish_at", "not-a-date");

    const result = await updateEpisodeScheduleAction(null, formData);

    expect(result).toEqual({
      message: "The publication date and time is invalid.",
      ok: false,
    });
    expect(mockUpdateEpisodePublishSchedule).not.toHaveBeenCalled();
  });

  it("updating the publish schedule calls the API and then redirects on success", async () => {
    mockUpdateEpisodePublishSchedule.mockResolvedValueOnce({
      episode: { reviewState: "", status: "scheduled" },
      ok: true,
    });

    const { updateEpisodeScheduleAction } = await import("./schedule-actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_public_id", "SeedSERSAAA1");
    formData.set("episode_public_id", "SeedEPSDAAA1");
    formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
    formData.set("publish_at", "2099-06-01T10:00:00Z");

    await updateEpisodeScheduleAction(null, formData);

    expect(mockUpdateEpisodePublishSchedule).toHaveBeenCalledWith(
      {
        episodeId: "018f0e6a-4000-7000-8000-000000000001",
        publishAt: "2099-06-01T10:00:00Z",
        tenantId: TENANT_ID,
      },
      "en"
    );
    // The dashboard counts drafts and scheduled episodes and lists them in its
    // publishing queue, so a new schedule changes what it shows.
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:dashboard`);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?schedule_updated=1"
    );
  });

  it.each([
    {
      before: { reviewState: "", status: "draft" },
      flash: "schedule_submitted",
      name: "a draft submitted by its time",
      saved: { reviewState: "in_review", status: "scheduled" },
    },
    {
      before: { reviewState: "returned", status: "scheduled" },
      flash: "schedule_submitted",
      name: "a returned episode submitted again by another time",
      saved: { reviewState: "in_review", status: "scheduled" },
    },
    {
      before: { reviewState: "approved", status: "scheduled" },
      flash: "review_reopened",
      name: "an approved episode given another time",
      saved: { reviewState: "in_review", status: "scheduled" },
    },
    {
      before: { reviewState: "approved", status: "published" },
      flash: "schedule_submitted",
      name: "a published episode taken off the site until a time ahead",
      saved: { reviewState: "in_review", status: "scheduled" },
    },
    {
      before: { reviewState: "approved", status: "scheduled" },
      flash: "schedule_updated",
      name: "an approved episode saved with the time it has",
      saved: { reviewState: "approved", status: "scheduled" },
    },
    {
      before: { reviewState: "in_review", status: "scheduled" },
      flash: "schedule_updated",
      name: "an episode already in review",
      saved: { reviewState: "in_review", status: "scheduled" },
    },
    {
      before: { reviewState: "in_review", status: "scheduled" },
      flash: "schedule_updated",
      name: "an episode made a draft",
      saved: { reviewState: "", status: "draft" },
    },
  ])(
    "updating the publish schedule answers $flash for $name",
    async ({ before, flash, saved }) => {
      mockGetEpisode.mockResolvedValue({
        episode: {
          ...before,
          id: "018f0e6a-4000-7000-8000-000000000001",
          publicId: "SeedEPSDAAA1",
        },
        ok: true,
      });
      mockUpdateEpisodePublishSchedule.mockResolvedValueOnce({
        episode: saved,
        ok: true,
      });

      const { updateEpisodeScheduleAction } =
        await import("./schedule-actions");

      await updateEpisodeScheduleAction(
        null,
        layoutFormData({ publish_at: "2099-06-01T10:00:00Z" })
      );

      expect(mockRedirect).toHaveBeenCalledExactlyOnceWith(
        `/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?${flash}=1`
      );
    }
  );

  it("updating the publish schedule stays on the form and clears no tag when the API refuses it", async () => {
    mockUpdateEpisodePublishSchedule.mockResolvedValueOnce({
      message: "The schedule was refused.",
      ok: false,
    });

    const { updateEpisodeScheduleAction } = await import("./schedule-actions");

    const result = await updateEpisodeScheduleAction(
      null,
      layoutFormData({ publish_at: "2099-06-01T10:00:00Z" })
    );

    expect(result).toEqual({
      message: "The schedule was refused.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("updating the publish schedule reads the datetime-local wall clock in the tenant time zone", async () => {
    mockReadTenantTimeZone.mockResolvedValue("America/Los_Angeles");
    mockUpdateEpisodePublishSchedule.mockResolvedValueOnce({
      episode: { reviewState: "", status: "scheduled" },
      ok: true,
    });

    const { updateEpisodeScheduleAction } = await import("./schedule-actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_public_id", "SeedSERSAAA1");
    formData.set("episode_public_id", "SeedEPSDAAA1");
    formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
    // Zone-less wall clock, as posted by <input type="datetime-local">.
    formData.set("publish_at", "2099-06-01T10:00");

    await updateEpisodeScheduleAction(null, formData);

    // PDT (UTC-7) in June — 10:00 in Los Angeles is 17:00Z.
    expect(mockUpdateEpisodePublishSchedule).toHaveBeenCalledWith(
      {
        episodeId: "018f0e6a-4000-7000-8000-000000000001",
        publishAt: "2099-06-01T17:00:00Z",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockReadTenantTimeZone).toHaveBeenCalledWith(TENANT_ID);
  });

  // The API publishes a draft at once with a time that has passed, and leaves
  // a published episode as it is, so the time a published episode was opened
  // with saves rather than failing.
  it("updating the publish schedule sends a time that has passed to the API", async () => {
    mockUpdateEpisodePublishSchedule.mockResolvedValueOnce({
      episode: { reviewState: "", status: "scheduled" },
      ok: true,
    });

    const { updateEpisodeScheduleAction } = await import("./schedule-actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_public_id", "SeedSERSAAA1");
    formData.set("episode_public_id", "SeedEPSDAAA1");
    formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
    formData.set("publish_at", "2020-06-01T10:00:00Z");

    await updateEpisodeScheduleAction(null, formData);

    expect(mockUpdateEpisodePublishSchedule).toHaveBeenCalledWith(
      {
        episodeId: "018f0e6a-4000-7000-8000-000000000001",
        publishAt: "2020-06-01T10:00:00Z",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?schedule_updated=1"
    );
  });

  it("updating the publish schedule rejects a date-only publish_at as malformed", async () => {
    const { updateEpisodeScheduleAction } = await import("./schedule-actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_public_id", "SeedSERSAAA1");
    formData.set("episode_public_id", "SeedEPSDAAA1");
    formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
    formData.set("publish_at", "2099-06-01");

    const result = await updateEpisodeScheduleAction(null, formData);

    expect(result).toEqual({
      message: "The publication date and time is invalid.",
      ok: false,
    });
    expect(mockUpdateEpisodePublishSchedule).not.toHaveBeenCalled();
  });

  const imageIds = [
    "018f0e6a-7000-7000-8000-000000000001",
    "018f0e6a-7000-7000-8000-000000000002",
  ];

  it("reordering images refuses an order holding something other than an image id", async () => {
    const { reorderEpisodeImagesAction } = await import("./image-actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
    formData.set(
      "ordered_image_ids",
      JSON.stringify([...imageIds, "not-an-id"])
    );

    await expect(reorderEpisodeImagesAction(formData)).resolves.toEqual({
      message: "Information required to update the sort order is missing.",
      ok: false,
    });
    expect(mockReorderEpisodeImages).not.toHaveBeenCalled();
  });

  it("reordering images returns an error for invalid ordered_image_ids", async () => {
    const { reorderEpisodeImagesAction } = await import("./image-actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
    formData.set("ordered_image_ids", "not-json");

    const result = await reorderEpisodeImagesAction(formData);

    expect(result).toEqual({
      message: "There are no images to reorder.",
      ok: false,
    });
    expect(mockReorderEpisodeImages).not.toHaveBeenCalled();
  });

  it("reordering images reflects the result of the reorder API on success", async () => {
    mockReorderEpisodeImages.mockResolvedValueOnce({ ok: true });

    const { reorderEpisodeImagesAction } = await import("./image-actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
    formData.set("ordered_image_ids", JSON.stringify(imageIds));

    const result = await reorderEpisodeImagesAction(formData);

    expect(mockReorderEpisodeImages).toHaveBeenCalledWith(
      {
        episodeId: "018f0e6a-4000-7000-8000-000000000001",
        imageIds: [...imageIds],
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
    expect(result).toEqual({ ok: true, reviewReopened: false });
  });

  it.each([
    [
      true,
      [`tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`],
    ],
    [false, []],
  ])(
    "refusing an order of the images clears the episode's tag only when the pages changed (%s)",
    async (conflict, clearedTags) => {
      mockUpdateTag.mockClear();
      mockReorderEpisodeImages.mockResolvedValueOnce({
        conflict,
        message: "The order was refused.",
        ok: false,
      });

      const { reorderEpisodeImagesAction } = await import("./image-actions");
      const formData = new FormData();
      formData.set("tenant_id", TENANT_ID);
      formData.set("episode_id", "018f0e6a-4000-7000-8000-000000000001");
      formData.set("ordered_image_ids", JSON.stringify(imageIds));

      await expect(reorderEpisodeImagesAction(formData)).resolves.toEqual({
        message: "The order was refused.",
        ok: false,
      });
      expect(mockUpdateTag.mock.calls.flat()).toEqual(clearedTags);
    }
  );

  it("replacing the credits clears the episode's tags before it redirects", async () => {
    mockReplaceEpisodeCredits.mockResolvedValueOnce({ ok: true });

    const { replaceEpisodeCreditsAction } = await import("./credits-actions");
    await replaceEpisodeCreditsAction(
      { message: "", ok: false },
      layoutFormData({ creator_credits: "[]" })
    );

    expect(mockReplaceEpisodeCredits).toHaveBeenCalledWith(
      {
        creatorCredits: [],
        episodeId: "018f0e6a-4000-7000-8000-000000000001",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?credits_updated=1"
    );
  });

  it("replacing the credits sends every credit with the share it was posted with", async () => {
    mockReplaceEpisodeCredits.mockResolvedValueOnce({ ok: true });

    const { replaceEpisodeCreditsAction } = await import("./credits-actions");
    await replaceEpisodeCreditsAction(
      null,
      layoutFormData({ creator_credits: JSON.stringify(creatorCredits) })
    );

    expect(mockReplaceEpisodeCredits).toHaveBeenCalledExactlyOnceWith(
      {
        creatorCredits,
        episodeId: "018f0e6a-4000-7000-8000-000000000001",
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it.each([
    ["text that is not JSON", "not-json"],
    ["JSON that is not a list", "{}"],
    [
      "a share above 100%",
      JSON.stringify([
        creatorCredits[0],
        { ...creatorCredits[1], shareBps: 10_001 },
      ]),
    ],
    [
      "a share below 0%",
      JSON.stringify([
        creatorCredits[0],
        { ...creatorCredits[1], shareBps: -1 },
      ]),
    ],
  ])(
    "replacing the credits refuses %s without sending any credit",
    async (_name, posted) => {
      const { replaceEpisodeCreditsAction } = await import("./credits-actions");

      const result = await replaceEpisodeCreditsAction(
        null,
        layoutFormData({ creator_credits: posted })
      );

      expect(result).toEqual({
        message: "Every author credit needs an author and a role.",
        ok: false,
      });
      expect(mockReplaceEpisodeCredits).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it("replacing the credits stays on the form and clears no tag when the API refuses them", async () => {
    mockReplaceEpisodeCredits.mockResolvedValueOnce({
      message: "The credits were refused.",
      ok: false,
    });

    const { replaceEpisodeCreditsAction } = await import("./credits-actions");

    const result = await replaceEpisodeCreditsAction(
      null,
      layoutFormData({ creator_credits: JSON.stringify(creatorCredits) })
    );

    expect(result).toEqual({
      message: "The credits were refused.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  describe("submitting the episode for review", () => {
    it("submits the episode and redirects back to it", async () => {
      mockSubmitEpisodeForReview.mockResolvedValueOnce({ ok: true });

      const { submitEpisodeForReviewAction } = await import("./review-actions");

      await submitEpisodeForReviewAction(null, layoutFormData({}));

      expect(mockSubmitEpisodeForReview).toHaveBeenCalledWith(
        {
          episodeId: "018f0e6a-4000-7000-8000-000000000001",
          tenantId: TENANT_ID,
        },
        "en"
      );
      // The dashboard and the episode list mark what waits on review.
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:dashboard`
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes`
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`
      );
      expect(mockRedirect).toHaveBeenCalledWith(
        "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?review_submitted=1"
      );
    });

    it("reports a refusal without redirecting", async () => {
      mockSubmitEpisodeForReview.mockResolvedValueOnce({
        message: "The review changed.",
        ok: false,
      });

      const { submitEpisodeForReviewAction } = await import("./review-actions");

      const result = await submitEpisodeForReviewAction(
        null,
        layoutFormData({})
      );

      expect(result).toEqual({ message: "The review changed.", ok: false });
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });

  describe("deciding the episode's review", () => {
    it("approves with the comment written beside it", async () => {
      mockApproveEpisode.mockResolvedValueOnce({ ok: true });

      const { decideEpisodeReviewAction } = await import("./review-actions");

      await decideEpisodeReviewAction(
        null,
        layoutFormData({ comment: "  Looks good.  ", decision: "approve" })
      );

      expect(mockApproveEpisode).toHaveBeenCalledWith(
        {
          comment: "Looks good.",
          episodeId: "018f0e6a-4000-7000-8000-000000000001",
          tenantId: TENANT_ID,
        },
        "en"
      );
      expect(mockReturnEpisode).not.toHaveBeenCalled();
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:dashboard`
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes`
      );
      expect(mockRedirect).toHaveBeenCalledWith(
        "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?review_approved=1"
      );
    });

    it("approves without a comment", async () => {
      mockApproveEpisode.mockResolvedValueOnce({ ok: true });

      const { decideEpisodeReviewAction } = await import("./review-actions");

      await decideEpisodeReviewAction(
        null,
        layoutFormData({ comment: "", decision: "approve" })
      );

      expect(mockApproveEpisode).toHaveBeenCalledWith(
        expect.objectContaining({ comment: "" }),
        "en"
      );
    });

    it("returns with what to fix", async () => {
      mockReturnEpisode.mockResolvedValueOnce({ ok: true });

      const { decideEpisodeReviewAction } = await import("./review-actions");

      await decideEpisodeReviewAction(
        null,
        layoutFormData({ comment: "Fix page 3.", decision: "return" })
      );

      expect(mockReturnEpisode).toHaveBeenCalledWith(
        {
          comment: "Fix page 3.",
          episodeId: "018f0e6a-4000-7000-8000-000000000001",
          tenantId: TENANT_ID,
        },
        "en"
      );
      expect(mockApproveEpisode).not.toHaveBeenCalled();
      expect(mockRedirect).toHaveBeenCalledWith(
        "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?review_returned=1"
      );
    });

    it("refuses a return that says nothing, beside the comment", async () => {
      const { decideEpisodeReviewAction } = await import("./review-actions");

      const result = await decideEpisodeReviewAction(
        null,
        layoutFormData({ comment: "   ", decision: "return" })
      );

      expect(result).toEqual({
        fieldErrors: {
          comment: "Write what to fix before returning the episode.",
        },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockReturnEpisode).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });

    it("refuses a submission that names no decision", async () => {
      const { decideEpisodeReviewAction } = await import("./review-actions");

      const result = await decideEpisodeReviewAction(
        null,
        layoutFormData({ comment: "Fine." })
      );

      expect(result).toMatchObject({
        message: "Choose whether to approve or return the episode.",
        ok: false,
      });
      expect(mockApproveEpisode).not.toHaveBeenCalled();
      expect(mockReturnEpisode).not.toHaveBeenCalled();
    });
  });

  describe("adding a free reading period", () => {
    it("schedules the period on the episode and clears the windows' tag before it redirects", async () => {
      mockCreateEpisodeFreeWindow.mockResolvedValueOnce({
        freeWindow: { id: "WINDOW1" },
        ok: true,
      });

      const { createEpisodeFreeWindowAction } =
        await import("./free-window-actions");

      await createEpisodeFreeWindowAction(
        null,
        layoutFormData({ ends_at: ENDS_AT, starts_at: STARTS_AT })
      );

      expect(mockCreateEpisodeFreeWindow).toHaveBeenCalledWith(
        {
          endsAt: ENDS_AT,
          episodeId: "018f0e6a-4000-7000-8000-000000000001",
          startsAt: STARTS_AT,
          tenantId: TENANT_ID,
        },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episode-free-windows`
      );
      expect(mockRedirect).toHaveBeenCalledWith(
        "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?free_window_created=1"
      );
    });

    it("reads the period's wall clocks in the tenant time zone", async () => {
      mockReadTenantTimeZone.mockResolvedValue("America/Los_Angeles");
      mockCreateEpisodeFreeWindow.mockResolvedValueOnce({
        freeWindow: { id: "WINDOW1" },
        ok: true,
      });

      const { createEpisodeFreeWindowAction } =
        await import("./free-window-actions");

      // Zone-less wall clocks, as posted by <input type="datetime-local">, on
      // either side of the switch to daylight saving time.
      await createEpisodeFreeWindowAction(
        null,
        layoutFormData({
          ends_at: "2026-03-08T10:00",
          starts_at: "2026-03-07T10:00",
        })
      );

      expect(mockCreateEpisodeFreeWindow).toHaveBeenCalledWith(
        expect.objectContaining({
          // PDT (UTC-7)
          endsAt: "2026-03-08T17:00:00Z",
          // PST (UTC-8)
          startsAt: "2026-03-07T18:00:00Z",
        }),
        "en"
      );
      expect(mockReadTenantTimeZone).toHaveBeenCalledWith(TENANT_ID);
    });

    it("refuses a period that ends before it starts without calling the API", async () => {
      const { createEpisodeFreeWindowAction } =
        await import("./free-window-actions");

      const result = await createEpisodeFreeWindowAction(
        null,
        layoutFormData({ ends_at: STARTS_AT, starts_at: ENDS_AT })
      );

      expect(result).toEqual({
        fieldErrors: {
          ends_at:
            "Enter an end that is after the start and still in the future.",
        },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockCreateEpisodeFreeWindow).not.toHaveBeenCalled();
    });

    it("shows the failure the API reported and stays on the form", async () => {
      mockCreateEpisodeFreeWindow.mockResolvedValueOnce({
        message: "overlaps",
        ok: false,
      });

      const { createEpisodeFreeWindowAction } =
        await import("./free-window-actions");

      const result = await createEpisodeFreeWindowAction(
        null,
        layoutFormData({ ends_at: ENDS_AT, starts_at: STARTS_AT })
      );

      expect(result).toEqual({ message: "overlaps", ok: false });
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });

  describe("adding a campaign price", () => {
    it("schedules the price and period on the episode and clears the campaigns' tag before it redirects", async () => {
      mockCreateEpisodeCampaignPrice.mockResolvedValueOnce({
        campaignPrice: { id: "CAMPAIGN1" },
        ok: true,
      });

      const { createEpisodeCampaignPriceAction } =
        await import("./campaign-price-actions");

      await createEpisodeCampaignPriceAction(
        null,
        campaignFormData({ ends_at: ENDS_AT, starts_at: STARTS_AT })
      );

      expect(mockCreateEpisodeCampaignPrice).toHaveBeenCalledWith(
        {
          currency: "JPY",
          endsAt: ENDS_AT,
          episodeId: "018f0e6a-4000-7000-8000-000000000001",
          price: 300,
          startsAt: STARTS_AT,
          tenantId: TENANT_ID,
        },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episode-campaign-prices`
      );
      expect(mockRedirect).toHaveBeenCalledWith(
        "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?campaign_price_created=1"
      );
    });

    it.each([
      ["a blank price", ""],
      ["a price of zero", "0"],
      ["a price with more decimal places than the currency has", "300.5"],
    ])("refuses %s without calling the API", async (_name, price) => {
      const { createEpisodeCampaignPriceAction } =
        await import("./campaign-price-actions");

      const result = await createEpisodeCampaignPriceAction(
        null,
        campaignFormData({ price })
      );

      expect(result).toEqual({
        fieldErrors: {
          price:
            "Campaign price must be more than 0, with no more decimal places than the currency has.",
        },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockCreateEpisodeCampaignPrice).not.toHaveBeenCalled();
    });

    it("refuses a price typed in a currency the tenant no longer sells in", async () => {
      const { createEpisodeCampaignPriceAction } =
        await import("./campaign-price-actions");

      const result = await createEpisodeCampaignPriceAction(
        null,
        campaignFormData({ price_currency: "USD" })
      );

      expect(result).toMatchObject({ ok: false });
      expect(mockCreateEpisodeCampaignPrice).not.toHaveBeenCalled();
    });

    it("reads the period's wall clocks in the tenant time zone", async () => {
      mockReadTenantTimeZone.mockResolvedValue("America/Los_Angeles");
      mockCreateEpisodeCampaignPrice.mockResolvedValueOnce({
        campaignPrice: { id: "CAMPAIGN1" },
        ok: true,
      });

      const { createEpisodeCampaignPriceAction } =
        await import("./campaign-price-actions");

      // Zone-less wall clocks, as posted by <input type="datetime-local">, on
      // either side of the switch to daylight saving time.
      await createEpisodeCampaignPriceAction(
        null,
        campaignFormData({
          ends_at: "2026-03-08T10:00",
          starts_at: "2026-03-07T10:00",
        })
      );

      expect(mockCreateEpisodeCampaignPrice).toHaveBeenCalledWith(
        expect.objectContaining({
          // PDT (UTC-7)
          endsAt: "2026-03-08T17:00:00Z",
          // PST (UTC-8)
          startsAt: "2026-03-07T18:00:00Z",
        }),
        "en"
      );
      expect(mockReadTenantTimeZone).toHaveBeenCalledWith(TENANT_ID);
    });

    it("refuses a period that ends before it starts without calling the API", async () => {
      const { createEpisodeCampaignPriceAction } =
        await import("./campaign-price-actions");

      const result = await createEpisodeCampaignPriceAction(
        null,
        campaignFormData({ ends_at: STARTS_AT, starts_at: ENDS_AT })
      );

      expect(result).toEqual({
        fieldErrors: {
          ends_at:
            "Enter an end that is after the start and still in the future.",
        },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockCreateEpisodeCampaignPrice).not.toHaveBeenCalled();
    });

    it("shows the failure the API reported and stays on the form", async () => {
      mockCreateEpisodeCampaignPrice.mockResolvedValueOnce({
        message: "not cheaper",
        ok: false,
      });

      const { createEpisodeCampaignPriceAction } =
        await import("./campaign-price-actions");

      const result = await createEpisodeCampaignPriceAction(
        null,
        campaignFormData({})
      );

      expect(result).toEqual({ message: "not cheaper", ok: false });
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });

  describe("renaming the episode", () => {
    it("sends the trimmed title and clears every read that shows it", async () => {
      mockUpdateEpisodeTitle.mockResolvedValueOnce({
        episode: { title: "Episode 1 — Morning" },
        ok: true,
      });

      const { updateEpisodeTitleAction } = await import("./title-actions");
      await updateEpisodeTitleAction(
        null,
        layoutFormData({ title: "  Episode 1 — Morning  " })
      );

      expect(mockUpdateEpisodeTitle).toHaveBeenCalledWith(
        {
          episodeId: "018f0e6a-4000-7000-8000-000000000001",
          tenantId: TENANT_ID,
          title: "Episode 1 — Morning",
        },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes`
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`
      );
      // The access ticket and purchase lists name the episode each row opens.
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:access-tickets`
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:purchases`
      );
      expect(mockRedirect).toHaveBeenCalledWith(
        "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?title_updated=1"
      );
    });

    it("refuses a title of nothing but white space", async () => {
      const { updateEpisodeTitleAction } = await import("./title-actions");

      const result = await updateEpisodeTitleAction(
        null,
        layoutFormData({ title: "   " })
      );

      expect(result).toEqual({ message: "Title is required.", ok: false });
      expect(mockUpdateEpisodeTitle).not.toHaveBeenCalled();
    });

    it("shows the failure the API reported and stays on the form", async () => {
      mockUpdateEpisodeTitle.mockResolvedValueOnce({
        message: "Could not update the title. Please try again later.",
        ok: false,
      });

      const { updateEpisodeTitleAction } = await import("./title-actions");

      const result = await updateEpisodeTitleAction(
        null,
        layoutFormData({ title: "Episode 1" })
      );

      expect(result).toEqual({
        message: "Could not update the title. Please try again later.",
        ok: false,
      });
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });

    it("saves the title in the language of the tab the form is on, and returns to that tab", async () => {
      mockUpdateEpisodeTitle.mockResolvedValueOnce({
        episode: { title: "Episode 1 — Morning" },
        ok: true,
      });

      const { updateEpisodeTitleAction } = await import("./title-actions");
      await updateEpisodeTitleAction(
        null,
        layoutFormData({
          title: "Episode 1 — Morning",
          translation_locale: "en",
        })
      );

      expect(mockUpdateEpisodeTitle).toHaveBeenCalledWith(
        {
          episodeId: "018f0e6a-4000-7000-8000-000000000001",
          tenantId: TENANT_ID,
          title: "Episode 1 — Morning",
          translationLocale: "en",
        },
        "en"
      );
      expect(mockRedirect).toHaveBeenCalledWith(
        "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?locale=en&title_updated=1"
      );
    });

    it("refuses a language this build serves no catalog for", async () => {
      const { updateEpisodeTitleAction } = await import("./title-actions");

      const result = await updateEpisodeTitleAction(
        null,
        layoutFormData({ title: "Episode 1", translation_locale: "xx" })
      );

      expect(result).toEqual({
        message: "Choose a supported language.",
        ok: false,
      });
      expect(mockUpdateEpisodeTitle).not.toHaveBeenCalled();
    });
  });

  describe("deleting one language's title", () => {
    it("deletes the translation, clears every read that shows the title, and opens the episode on another", async () => {
      mockDeleteEpisodeTranslation.mockResolvedValueOnce({ ok: true });

      const { deleteEpisodeTranslationAction } =
        await import("./title-actions");

      await deleteEpisodeTranslationAction(
        null,
        layoutFormData({ translation_locale: "en" })
      );

      expect(mockDeleteEpisodeTranslation).toHaveBeenCalledWith(
        {
          episodeId: "018f0e6a-4000-7000-8000-000000000001",
          tenantId: TENANT_ID,
          translationLocale: "en",
        },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes`
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:access-tickets`
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:purchases`
      );
      expect(mockRedirect).toHaveBeenCalledWith(
        "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?translation_deleted=1"
      );
    });

    it("shows the refusal the API gave and stays on the screen", async () => {
      mockDeleteEpisodeTranslation.mockResolvedValueOnce({
        message:
          "An episode keeps at least one translation, so its last one cannot be deleted.",
        ok: false,
      });

      const { deleteEpisodeTranslationAction } =
        await import("./title-actions");

      const result = await deleteEpisodeTranslationAction(
        null,
        layoutFormData({ translation_locale: "ja" })
      );

      expect(result).toEqual({
        message:
          "An episode keeps at least one translation, so its last one cannot be deleted.",
        ok: false,
      });
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });

    it("refuses a delete that names no language", async () => {
      const { deleteEpisodeTranslationAction } =
        await import("./title-actions");

      const result = await deleteEpisodeTranslationAction(
        null,
        layoutFormData({})
      );

      expect(result).toEqual({
        message: "Choose a supported language.",
        ok: false,
      });
      expect(mockDeleteEpisodeTranslation).not.toHaveBeenCalled();
    });
  });

  describe("changing the price and reading period", () => {
    it("sends both values and clears the reads that show them", async () => {
      mockUpdateEpisodePricing.mockResolvedValueOnce({
        episode: { price: 120, readingPeriodHours: 72 },
        ok: true,
      });

      const { updateEpisodePricingAction } = await import("./pricing-actions");
      await updateEpisodePricingAction(
        null,
        layoutFormData({
          price: "120",
          price_currency: "JPY",
          reading_period_hours: "72",
        })
      );

      expect(mockUpdateEpisodePricing).toHaveBeenCalledWith(
        {
          currency: "JPY",
          episodeId: "018f0e6a-4000-7000-8000-000000000001",
          previewPageCount: 0,
          price: 120,
          readingPeriodHours: 72,
          rentalPeriodHours: 0,
          rentalPrice: 0,
          tenantId: TENANT_ID,
        },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes`
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`
      );
      expect(mockRedirect).toHaveBeenCalledWith(
        "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?pricing_updated=1"
      );
    });

    it("sends the rental beside the permanent copy", async () => {
      mockUpdateEpisodePricing.mockResolvedValueOnce({
        episode: { price: 120, readingPeriodHours: 0 },
        ok: true,
      });

      const { updateEpisodePricingAction } = await import("./pricing-actions");
      await updateEpisodePricingAction(
        null,
        layoutFormData({
          price: "120",
          price_currency: "JPY",
          reading_period_hours: "0",
          rental_period_hours: "48",
          rental_price: "80",
        })
      );

      expect(mockUpdateEpisodePricing).toHaveBeenCalledWith(
        expect.objectContaining({ rentalPeriodHours: 48, rentalPrice: 80 }),
        "en"
      );
    });

    it("sends the pages a priced episode opens before a purchase", async () => {
      mockUpdateEpisodePricing.mockResolvedValueOnce({
        episode: { price: 120, readingPeriodHours: 0 },
        ok: true,
      });

      const { updateEpisodePricingAction } = await import("./pricing-actions");
      await updateEpisodePricingAction(
        null,
        layoutFormData({
          preview_page_count: "3",
          price: "120",
          price_currency: "JPY",
          reading_period_hours: "0",
        })
      );

      expect(mockUpdateEpisodePricing).toHaveBeenCalledWith(
        expect.objectContaining({ previewPageCount: 3 }),
        "en"
      );
    });

    // A form rendered while the episode was priced still posts its count.
    it("stores no preview on an episode made free", async () => {
      mockUpdateEpisodePricing.mockResolvedValueOnce({
        episode: { price: 0, readingPeriodHours: 0 },
        ok: true,
      });

      const { updateEpisodePricingAction } = await import("./pricing-actions");
      await updateEpisodePricingAction(
        null,
        layoutFormData({
          preview_page_count: "3",
          price: "0",
          price_currency: "JPY",
          reading_period_hours: "0",
        })
      );

      expect(mockUpdateEpisodePricing).toHaveBeenCalledWith(
        expect.objectContaining({ previewPageCount: 0, price: 0 }),
        "en"
      );
    });

    it("refuses a negative preview page count in words that name the field", async () => {
      const { updateEpisodePricingAction } = await import("./pricing-actions");

      const result = await updateEpisodePricingAction(
        null,
        layoutFormData({
          preview_page_count: "-1",
          price: "120",
          price_currency: "JPY",
          reading_period_hours: "0",
        })
      );

      expect(result).toEqual({
        fieldErrors: {
          preview_page_count:
            "Preview pages must be a whole number, 0 or more.",
        },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockUpdateEpisodePricing).not.toHaveBeenCalled();
    });

    // The period starts at the series' whether or not the episode is rented,
    // so a blank rental price is what stops renting it.
    it("stops renting the episode when the rental price is blank", async () => {
      mockUpdateEpisodePricing.mockResolvedValueOnce({
        episode: { price: 120, readingPeriodHours: 0 },
        ok: true,
      });

      const { updateEpisodePricingAction } = await import("./pricing-actions");
      await updateEpisodePricingAction(
        null,
        layoutFormData({
          price: "120",
          price_currency: "JPY",
          reading_period_hours: "0",
          rental_period_hours: "48",
          rental_price: "",
        })
      );

      expect(mockUpdateEpisodePricing).toHaveBeenCalledWith(
        expect.objectContaining({ rentalPeriodHours: 0, rentalPrice: 0 }),
        "en"
      );
    });

    // The API's rules for a rental, checked before anything is sent.
    it.each([
      [
        "a rental that costs as much as the permanent copy",
        "rental_price",
        "120",
        "120",
        "48",
        "Rental price must be lower than the price. A free episode cannot be rented.",
      ],
      [
        "a rental of a free episode",
        "rental_price",
        "0",
        "80",
        "48",
        "Rental price must be lower than the price. A free episode cannot be rented.",
      ],
      [
        "a free rental",
        "rental_price",
        "120",
        "0",
        "48",
        "Rental price must be more than 0, with no more decimal places than the currency has.",
      ],
      [
        "a rental price in a fraction of a yen",
        "rental_price",
        "120",
        "80.5",
        "48",
        "Rental price must be more than 0, with no more decimal places than the currency has.",
      ],
      [
        "a rental with no period",
        "rental_period_hours",
        "120",
        "80",
        "",
        "Rental period must be a whole number of hours, 1 or more, when a rental price is set.",
      ],
      [
        "a rental for no time",
        "rental_period_hours",
        "120",
        "80",
        "0",
        "Rental period must be a whole number of hours, 1 or more, when a rental price is set.",
      ],
      [
        "a rental for a fraction of an hour",
        "rental_period_hours",
        "120",
        "80",
        "1.9",
        "Rental period must be a whole number of hours, 1 or more, when a rental price is set.",
      ],
    ])(
      "refuses %s",
      async (_case, field, price, rentalPrice, rentalPeriodHours, message) => {
        const { updateEpisodePricingAction } =
          await import("./pricing-actions");

        const result = await updateEpisodePricingAction(
          null,
          layoutFormData({
            price,
            price_currency: "JPY",
            reading_period_hours: "0",
            rental_period_hours: rentalPeriodHours,
            rental_price: rentalPrice,
          })
        );

        expect(result).toEqual({
          fieldErrors: { [field]: message },
          message: "Please check the information you entered.",
          ok: false,
        });
        expect(mockUpdateEpisodePricing).not.toHaveBeenCalled();
      }
    );

    // The new-episode form's rules, which stop at what an int32 field carries
    // and at the decimal places of the tenant's currency.
    it.each([
      [
        "a negative price",
        "price",
        "-1",
        "72",
        "Price must be 0 or more, with no more decimal places than the currency has.",
      ],
      [
        "a price past an int32",
        "price",
        "2147483648",
        "72",
        "Price must be 0 or more, with no more decimal places than the currency has.",
      ],
      [
        "a fraction of a yen",
        "price",
        "100.5",
        "72",
        "Price must be 0 or more, with no more decimal places than the currency has.",
      ],
      [
        "a reading period that is not a whole number",
        "reading_period_hours",
        "100",
        "a day",
        "Reading period must be a non-negative integer.",
      ],
    ])(
      "refuses %s",
      async (_case, field, price, readingPeriodHours, message) => {
        const { updateEpisodePricingAction } =
          await import("./pricing-actions");

        const result = await updateEpisodePricingAction(
          null,
          layoutFormData({
            price,
            price_currency: "JPY",
            reading_period_hours: readingPeriodHours,
          })
        );

        expect(result).toEqual({
          fieldErrors: { [field]: message },
          message: "Please check the information you entered.",
          ok: false,
        });
        expect(mockUpdateEpisodePricing).not.toHaveBeenCalled();
      }
    );

    // The form was opened while the tenant sold in another currency, so the
    // number in it is an amount of that currency.
    it("refuses a price typed in the currency the tenant sold in before", async () => {
      const { updateEpisodePricingAction } = await import("./pricing-actions");

      const result = await updateEpisodePricingAction(
        null,
        layoutFormData({
          price: "5.00",
          price_currency: "USD",
          reading_period_hours: "72",
        })
      );

      expect(result).toEqual({
        message:
          "The tenant's currency changed after this form was opened. Reload the page and enter the price again.",
        ok: false,
      });
      expect(mockUpdateEpisodePricing).not.toHaveBeenCalled();
    });

    it("shows the failure the API reported and stays on the form", async () => {
      mockUpdateEpisodePricing.mockResolvedValueOnce({
        message:
          "Could not update the price and reading period. Please try again later.",
        ok: false,
      });

      const { updateEpisodePricingAction } = await import("./pricing-actions");

      const result = await updateEpisodePricingAction(
        null,
        layoutFormData({
          price: "100",
          price_currency: "JPY",
          reading_period_hours: "0",
        })
      );

      expect(result).toEqual({
        message:
          "Could not update the price and reading period. Please try again later.",
        ok: false,
      });
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });

  describe("deleting a page", () => {
    it("deletes the page and clears the episode's tags", async () => {
      mockDeleteEpisodeImage.mockResolvedValueOnce({ images: [], ok: true });

      const { deleteEpisodeImageAction } = await import("./image-actions");

      const result = await deleteEpisodeImageAction(
        null,
        deleteImageFormData("018f0e6a-5000-7000-8000-000000000001")
      );

      expect(mockDeleteEpisodeImage).toHaveBeenCalledWith(
        {
          episodeId: "018f0e6a-4000-7000-8000-000000000001",
          imageId: "018f0e6a-5000-7000-8000-000000000001",
          tenantId: TENANT_ID,
        },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes`
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes:018f0e6a-4000-7000-8000-000000000001`
      );
      expect(result).toEqual({ message: "Page deleted.", ok: true });
    });

    it("leaves the tags alone when the delete failed", async () => {
      mockDeleteEpisodeImage.mockResolvedValueOnce({
        message:
          "The page could not be found. Reload the screen and try again.",
        ok: false,
      });

      const { deleteEpisodeImageAction } = await import("./image-actions");

      const result = await deleteEpisodeImageAction(
        null,
        deleteImageFormData("018f0e6a-5000-7000-8000-000000000001")
      );

      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(result).toEqual({
        message:
          "The page could not be found. Reload the screen and try again.",
        ok: false,
      });
    });

    it("refuses a page id that is not one", async () => {
      const { deleteEpisodeImageAction } = await import("./image-actions");

      const result = await deleteEpisodeImageAction(
        null,
        deleteImageFormData("not-an-id")
      );

      expect(result).toEqual({ message: "Page ID is missing.", ok: false });
      expect(mockDeleteEpisodeImage).not.toHaveBeenCalled();
    });
  });

  describe("deleting a free reading period", () => {
    it("deletes the window and clears the windows' tag", async () => {
      mockDeleteEpisodeFreeWindow.mockResolvedValueOnce({
        alreadyDeleted: false,
        ok: true,
      });

      const { deleteEpisodeFreeWindowAction } =
        await import("./free-window-actions");

      const result = await deleteEpisodeFreeWindowAction(
        null,
        deleteFormData("018f0e6a-4000-7000-8000-0000000000f1")
      );

      expect(mockDeleteEpisodeFreeWindow).toHaveBeenCalledWith(
        {
          freeWindowId: "018f0e6a-4000-7000-8000-0000000000f1",
          tenantId: TENANT_ID,
        },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episode-free-windows`
      );
      expect(result).toEqual({
        message: "Free reading period deleted.",
        ok: true,
      });
    });

    it("still clears the windows' tag when the window was already gone", async () => {
      mockDeleteEpisodeFreeWindow.mockResolvedValueOnce({
        alreadyDeleted: true,
        ok: true,
      });

      const { deleteEpisodeFreeWindowAction } =
        await import("./free-window-actions");

      const result = await deleteEpisodeFreeWindowAction(
        null,
        deleteFormData("018f0e6a-4000-7000-8000-0000000000f1")
      );

      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episode-free-windows`
      );
      expect(result).toEqual({
        message: "This free reading period has already been deleted.",
        ok: true,
      });
    });

    it("leaves the tag alone when the delete failed", async () => {
      mockDeleteEpisodeFreeWindow.mockResolvedValueOnce({
        message: "Could not delete the free reading period.",
        ok: false,
      });

      const { deleteEpisodeFreeWindowAction } =
        await import("./free-window-actions");

      const result = await deleteEpisodeFreeWindowAction(
        null,
        deleteFormData("018f0e6a-4000-7000-8000-0000000000f1")
      );

      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(result).toEqual({
        message: "Could not delete the free reading period.",
        ok: false,
      });
    });

    it("refuses a window id that is not one", async () => {
      const { deleteEpisodeFreeWindowAction } =
        await import("./free-window-actions");

      const result = await deleteEpisodeFreeWindowAction(
        null,
        deleteFormData("not-an-id")
      );

      expect(result).toMatchObject({ ok: false });
      expect(mockDeleteEpisodeFreeWindow).not.toHaveBeenCalled();
    });
  });

  describe("deleting a campaign price", () => {
    it("deletes the campaign and clears the campaigns' tag", async () => {
      mockDeleteEpisodeCampaignPrice.mockResolvedValueOnce({
        alreadyDeleted: false,
        ok: true,
      });

      const { deleteEpisodeCampaignPriceAction } =
        await import("./campaign-price-actions");

      const result = await deleteEpisodeCampaignPriceAction(
        null,
        deleteCampaignPriceFormData("018f0e6a-4000-7000-8000-0000000000c1")
      );

      expect(mockDeleteEpisodeCampaignPrice).toHaveBeenCalledWith(
        {
          campaignPriceId: "018f0e6a-4000-7000-8000-0000000000c1",
          tenantId: TENANT_ID,
        },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episode-campaign-prices`
      );
      expect(result).toEqual({ message: "Campaign price deleted.", ok: true });
    });

    it("still clears the campaigns' tag when the campaign was already gone", async () => {
      mockDeleteEpisodeCampaignPrice.mockResolvedValueOnce({
        alreadyDeleted: true,
        ok: true,
      });

      const { deleteEpisodeCampaignPriceAction } =
        await import("./campaign-price-actions");

      const result = await deleteEpisodeCampaignPriceAction(
        null,
        deleteCampaignPriceFormData("018f0e6a-4000-7000-8000-0000000000c1")
      );

      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episode-campaign-prices`
      );
      expect(result).toEqual({
        message: "This campaign price has already been deleted.",
        ok: true,
      });
    });

    it("leaves the tag alone when the delete failed", async () => {
      mockDeleteEpisodeCampaignPrice.mockResolvedValueOnce({
        message: "Could not delete the campaign price.",
        ok: false,
      });

      const { deleteEpisodeCampaignPriceAction } =
        await import("./campaign-price-actions");

      const result = await deleteEpisodeCampaignPriceAction(
        null,
        deleteCampaignPriceFormData("018f0e6a-4000-7000-8000-0000000000c1")
      );

      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(result).toEqual({
        message: "Could not delete the campaign price.",
        ok: false,
      });
    });

    it("refuses a campaign id that is not one", async () => {
      const { deleteEpisodeCampaignPriceAction } =
        await import("./campaign-price-actions");

      const result = await deleteEpisodeCampaignPriceAction(
        null,
        deleteCampaignPriceFormData("not-an-id")
      );

      expect(result).toMatchObject({ ok: false });
      expect(mockDeleteEpisodeCampaignPrice).not.toHaveBeenCalled();
    });
  });
});

const image = (name = "cover.png") =>
  new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });

/** Only the reported size matters to the schema, so the bytes stay cheap. */
const oversizedImage = () => {
  const file = image();
  Object.defineProperty(file, "size", { value: 10 * 1024 * 1024 + 1 });

  return file;
};

describe("episode eye-catch actions", () => {
  const episodeId = "018f0e6a-4000-7000-8000-000000000001";

  const storedVariant = {
    contentType: "image/webp",
    fileSizeBytes: 1024n,
    height: 3200,
    label: "portrait_2400w",
    url: "https://cdn.example.com/episodes/SeedEPSDAAA1/3x4.webp",
    variantType: "portrait",
    width: 2400,
  };

  const eyeCatchFormData = (fields: Record<string, string | File>) => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("episode_id", episodeId);

    for (const [name, value] of Object.entries(fields)) {
      formData.set(name, value);
    }

    return formData;
  };

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  describe("saving the whole eye-catch", () => {
    it("uploads the picked image and clears the episode's tags", async () => {
      mockUploadEpisodeEyeCatchImage.mockResolvedValueOnce({
        episode: {
          eyeCatchImageUpdatedAt: "2026-02-01T00:00:00Z",
          eyeCatchImageVariants: [storedVariant],
        },
        ok: true,
      });

      const { updateEpisodeEyeCatchAction } =
        await import("./eye-catch-actions");

      const result = await updateEpisodeEyeCatchAction(
        null,
        eyeCatchFormData({
          current_eye_catch_image_updated_at: "2026-01-01T00:00:00Z",
          eye_catch_image: image(),
        })
      );

      expect(result).toEqual({ message: "Cover image updated.", ok: true });
      expect(mockUploadEpisodeEyeCatchImage).toHaveBeenCalledWith(
        {
          episodeId,
          imageContentType: "image/png",
          imageData: new Uint8Array([1, 2, 3]),
          tenantId: TENANT_ID,
        },
        "en"
      );
      expect(mockDeleteEpisodeEyeCatchImage).not.toHaveBeenCalled();
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes`
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes:${episodeId}`
      );
    });

    it("removes the eye-catch when the delete toggle is on, whatever file is picked", async () => {
      mockDeleteEpisodeEyeCatchImage.mockResolvedValueOnce({
        episode: { eyeCatchImageUpdatedAt: "", eyeCatchImageVariants: [] },
        ok: true,
      });

      const { updateEpisodeEyeCatchAction } =
        await import("./eye-catch-actions");

      const result = await updateEpisodeEyeCatchAction(
        null,
        eyeCatchFormData({ clear_eye_catch_image: "1" })
      );

      expect(result).toEqual({ message: "Cover image updated.", ok: true });
      expect(mockDeleteEpisodeEyeCatchImage).toHaveBeenCalledWith(
        { episodeId, tenantId: TENANT_ID },
        "en"
      );
      expect(mockUploadEpisodeEyeCatchImage).not.toHaveBeenCalled();
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes:${episodeId}`
      );
    });

    it("asks for an image or the delete toggle when neither was given", async () => {
      const { updateEpisodeEyeCatchAction } =
        await import("./eye-catch-actions");

      const result = await updateEpisodeEyeCatchAction(
        null,
        eyeCatchFormData({})
      );

      expect(result).toEqual({
        message: "Select an image or choose to remove it.",
        ok: false,
      });
      expect(mockUploadEpisodeEyeCatchImage).not.toHaveBeenCalled();
      expect(mockDeleteEpisodeEyeCatchImage).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    });

    it("reports an upload whose timestamp did not move as not applied, and reads the episode again", async () => {
      mockUploadEpisodeEyeCatchImage.mockResolvedValueOnce({
        episode: {
          eyeCatchImageUpdatedAt: "2026-01-01T00:00:00Z",
          eyeCatchImageVariants: [storedVariant],
        },
        ok: true,
      });

      const { updateEpisodeEyeCatchAction } =
        await import("./eye-catch-actions");

      const result = await updateEpisodeEyeCatchAction(
        null,
        eyeCatchFormData({
          current_eye_catch_image_updated_at: "2026-01-01T00:00:00Z",
          eye_catch_image: image(),
        })
      );

      expect(result).toEqual({
        message:
          "The upload has not been applied. Select the image again and try again.",
        ok: false,
      });
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes:${episodeId}`
      );
    });

    it("reports an upload that came back with no variants", async () => {
      mockUploadEpisodeEyeCatchImage.mockResolvedValueOnce({
        episode: {
          eyeCatchImageUpdatedAt: "2026-02-01T00:00:00Z",
          eyeCatchImageVariants: [],
        },
        ok: true,
      });

      const { updateEpisodeEyeCatchAction } =
        await import("./eye-catch-actions");

      const result = await updateEpisodeEyeCatchAction(
        null,
        eyeCatchFormData({ eye_catch_image: image() })
      );

      expect(result).toEqual({
        message:
          "The upload was accepted, but generated images could not be confirmed. Please try again.",
        ok: false,
      });
    });

    it("passes on the failure the upload reported", async () => {
      mockUploadEpisodeEyeCatchImage.mockResolvedValueOnce({
        message: "Could not save the cover image. Please try again later.",
        ok: false,
      });

      const { updateEpisodeEyeCatchAction } =
        await import("./eye-catch-actions");

      const result = await updateEpisodeEyeCatchAction(
        null,
        eyeCatchFormData({ eye_catch_image: image() })
      );

      expect(result).toEqual({
        message: "Could not save the cover image. Please try again later.",
        ok: false,
      });
      expect(mockUpdateTag).not.toHaveBeenCalled();
    });

    it("refuses an episode id that is not one", async () => {
      const { updateEpisodeEyeCatchAction } =
        await import("./eye-catch-actions");

      const formData = eyeCatchFormData({ eye_catch_image: image() });
      formData.set("episode_id", "SeedEPSDAAA1");

      const result = await updateEpisodeEyeCatchAction(null, formData);

      expect(result).toEqual({ message: "Episode ID is missing.", ok: false });
      expect(mockUploadEpisodeEyeCatchImage).not.toHaveBeenCalled();
    });
  });

  describe("replacing one ratio", () => {
    it("uploads the image for the ratio and clears the episode's tags", async () => {
      mockUploadEpisodeEyeCatchAspectImage.mockResolvedValueOnce({
        episode: { eyeCatchImageVariants: [storedVariant] },
        ok: true,
      });

      const { uploadEpisodeEyeCatchAspectImageAction } =
        await import("./eye-catch-actions");

      const result = await uploadEpisodeEyeCatchAspectImageAction(
        null,
        eyeCatchFormData({
          aspect_image: image("wide.png"),
          variant_type: "landscape",
        })
      );

      expect(result).toEqual({
        message: "The image for this ratio was replaced.",
        ok: true,
      });
      expect(mockUploadEpisodeEyeCatchAspectImage).toHaveBeenCalledWith(
        {
          episodeId,
          crop: undefined,
          imageContentType: "image/png",
          imageData: new Uint8Array([1, 2, 3]),
          tenantId: TENANT_ID,
          variantType: "landscape",
        },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:episodes:${episodeId}`
      );
    });

    it("names the ratio's own minimum when the API refused the image", async () => {
      mockUploadEpisodeEyeCatchAspectImage.mockResolvedValueOnce({
        imageRejected: true,
        ok: false,
      });

      const { uploadEpisodeEyeCatchAspectImageAction } =
        await import("./eye-catch-actions");

      const result = await uploadEpisodeEyeCatchAspectImageAction(
        null,
        eyeCatchFormData({
          aspect_image: image("wide.png"),
          variant_type: "landscape",
        })
      );

      expect(result).toEqual({
        message:
          "Check the image. For this ratio, choose an image no larger than 10MB and at least 1600x900px, then try again.",
        ok: false,
      });
      expect(mockUpdateTag).not.toHaveBeenCalled();
    });

    it("asks for an image when none was picked", async () => {
      const { uploadEpisodeEyeCatchAspectImageAction } =
        await import("./eye-catch-actions");

      const result = await uploadEpisodeEyeCatchAspectImageAction(
        null,
        eyeCatchFormData({ variant_type: "square" })
      );

      expect(result).toEqual({
        message: "Select an image to upload.",
        ok: false,
      });
      expect(mockUploadEpisodeEyeCatchAspectImage).not.toHaveBeenCalled();
    });
  });
  describe("the episode eye-catch upload", () => {
    const uploads = [
      {
        name: "updateEpisodeEyeCatchAction",
        api: mockUploadEpisodeEyeCatchImage,
        run: async (actions: Actions, file: File) =>
          await actions.updateEpisodeEyeCatchAction(
            null,
            eyeCatchFormData({
              clear_eye_catch_image: "0",
              eye_catch_image: file,
            })
          ),
      },
      {
        name: "uploadEpisodeEyeCatchAspectImageAction",
        api: mockUploadEpisodeEyeCatchAspectImage,
        run: async (actions: Actions, file: File) =>
          await actions.uploadEpisodeEyeCatchAspectImageAction(
            null,
            eyeCatchFormData({ aspect_image: file, variant_type: "landscape" })
          ),
      },
    ];

    it.each(uploads)(
      "$name refuses an image over 10MB without reading it or calling the API",
      async ({ api, run }) => {
        const file = oversizedImage();
        const arrayBuffer = vi.spyOn(file, "arrayBuffer");

        const result = await run(await importActions(), file);

        expect(result).toMatchObject({
          message: "The image must be 10MB or smaller.",
          ok: false,
        });
        expect(arrayBuffer).not.toHaveBeenCalled();
        expect(api).not.toHaveBeenCalled();
      }
    );

    it.each(uploads)(
      "$name refuses a format publira server never reads without calling the API",
      async ({ api, run }) => {
        const file = new File(["<svg></svg>"], "image.svg", {
          type: "image/svg+xml",
        });

        const result = await run(await importActions(), file);

        expect(result).toMatchObject({
          message: "Select a JPEG, PNG, WebP, HEIC, AVIF, or JPEG XL image.",
          ok: false,
        });
        expect(api).not.toHaveBeenCalled();
      }
    );

    it.each(uploads)(
      "$name reads the image only once the session is confirmed",
      async (upload) => {
        upload.api.mockResolvedValueOnce({ message: "Refused.", ok: false });
        const file = image();
        const arrayBuffer = vi.spyOn(file, "arrayBuffer");

        await upload.run(await importActions(), file);

        expect(arrayBuffer).toHaveBeenCalledOnce();
        expect(arrayBuffer.mock.invocationCallOrder[0]).toBeGreaterThan(
          mockGetAccessToken.mock.invocationCallOrder[0] ?? Infinity
        );
      }
    );
  });
});

describe("renewEpisodePreviewUrlsAction", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("reads the URLs for the tenant the session is confirmed for", async () => {
    mockRenewEpisodeImageUrls.mockResolvedValueOnce({
      IMG001: "/images/episodes/IMG001?t=fresh",
    });
    const { renewEpisodePreviewUrlsAction } = await import("./image-actions");

    await expect(
      renewEpisodePreviewUrlsAction(
        TENANT_ID,
        "018f0e6a-4000-7000-8000-000000000001"
      )
    ).resolves.toEqual({ IMG001: "/images/episodes/IMG001?t=fresh" });
    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockRenewEpisodeImageUrls).toHaveBeenCalledWith({
      episodeId: "018f0e6a-4000-7000-8000-000000000001",
      tenantId: TENANT_ID,
    });
  });

  it("reads no URL for an operator the tenant turns away", async () => {
    const loginRedirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminSession.mockRejectedValueOnce(loginRedirect);
    const { renewEpisodePreviewUrlsAction } = await import("./image-actions");

    await expect(
      renewEpisodePreviewUrlsAction(
        TENANT_ID,
        "018f0e6a-4000-7000-8000-000000000001"
      )
    ).rejects.toBe(loginRedirect);
    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockRenewEpisodeImageUrls).not.toHaveBeenCalled();
  });

  it("answers no URL for an episode ID that is not one", async () => {
    const { renewEpisodePreviewUrlsAction } = await import("./image-actions");

    await expect(
      renewEpisodePreviewUrlsAction(TENANT_ID, "SeedEPSDAAA1")
    ).resolves.toEqual({});
    expect(mockRenewEpisodeImageUrls).not.toHaveBeenCalled();
  });

  it("answers no URL when the pages could not be read", async () => {
    mockRenewEpisodeImageUrls.mockImplementationOnce(() => Promise.resolve());
    const { renewEpisodePreviewUrlsAction } = await import("./image-actions");

    await expect(
      renewEpisodePreviewUrlsAction(
        TENANT_ID,
        "018f0e6a-4000-7000-8000-000000000001"
      )
    ).resolves.toEqual({});
  });
});

describe("deleteEpisodeAction", () => {
  const episodeId = "018f0e6a-4000-7000-8000-000000000001";
  const seriesId = "018f0e6a-4000-7000-8000-0000000000aa";

  const deleteEpisodeFormData = (titleConfirmation: string) =>
    layoutFormData({
      series_id: seriesId,
      title_confirmation: titleConfirmation,
    });

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetEpisode.mockResolvedValue({
      episode: { id: episodeId, publicId: "SeedEPSDAAA1", title: "Chapter 1" },
      ok: true,
    });
  });

  it("refuses a title that is not the episode's without calling the API", async () => {
    const { deleteEpisodeAction } = await import("./delete-actions");

    const result = await deleteEpisodeAction(
      null,
      deleteEpisodeFormData("Chapter 1 ")
    );

    expect(result).toEqual({
      message: "The title entered is not this episode's title.",
      ok: false,
    });
    expect(mockDeleteEpisode).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("keeps a refusal and the list it points to in the dialog", async () => {
    mockDeleteEpisode.mockResolvedValueOnce({
      message: "This episode cannot be deleted.",
      ok: false,
      reference: "purchases",
    });

    const { deleteEpisodeAction } = await import("./delete-actions");

    const result = await deleteEpisodeAction(
      null,
      deleteEpisodeFormData("Chapter 1")
    );

    expect(result).toEqual({
      message: "This episode cannot be deleted.",
      ok: false,
      reference: "purchases",
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("deletes the episode and names it to the series' episode list", async () => {
    mockDeleteEpisode.mockResolvedValueOnce({ ok: true });

    const { deleteEpisodeAction } = await import("./delete-actions");
    await deleteEpisodeAction(null, deleteEpisodeFormData("Chapter 1"));

    expect(mockDeleteEpisode).toHaveBeenCalledWith(
      { episodeId, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episodes:${episodeId}`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:volumes:${seriesId}`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:promotion-codes`
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1/episodes?deleted=1"
    );
  });
});

/** A form carrying every field any of the episode Actions reads, each valid. */
const everyFieldFormData = () => {
  const formData = campaignFormData({
    availability: "",
    campaign_price_id: "018f0e6a-6000-7000-8000-000000000001",
    clear_eye_catch_image: "0",
    creator_credits: "[]",
    decision: "approve",
    free_window_id: "018f0e6a-5000-7000-8000-000000000001",
    image_id: "018f0e6a-7000-7000-8000-000000000001",
    ordered_image_ids: JSON.stringify(["018f0e6a-7000-7000-8000-000000000001"]),
    preview_page_count: "0",
    publish_at: STARTS_AT,
    purchase_availability: "",
    reading_direction: "",
    reading_period_hours: "24",
    series_id: "018f0e6a-4000-7000-8000-0000000000aa",
    spread_start_source: "series",
    title: "Episode title",
    title_confirmation: "Episode title",
    translation_locale: "en",
    variant_type: "square",
  });

  formData.set("aspect_image", image());
  formData.set("eye_catch_image", image());

  return formData;
};

const expectNothingSent = () => {
  for (const write of [
    mockUpdateEpisodePublishSchedule,
    mockSubmitEpisodeForReview,
    mockApproveEpisode,
    mockReturnEpisode,
    mockUpdateEpisodeTitle,
    mockDeleteEpisodeTranslation,
    mockDeleteEpisode,
    mockUpdateEpisodePricing,
    mockUpdateEpisodeAvailability,
    mockUpdateEpisodePurchaseAvailability,
    mockUpdateEpisodeLayout,
    mockReplaceEpisodeCredits,
    mockUploadEpisodeEyeCatchImage,
    mockDeleteEpisodeEyeCatchImage,
    mockUploadEpisodeEyeCatchAspectImage,
    mockReorderEpisodeImages,
    mockDeleteEpisodeImage,
    mockCreateEpisodeFreeWindow,
    mockDeleteEpisodeFreeWindow,
    mockCreateEpisodeCampaignPrice,
    mockDeleteEpisodeCampaignPrice,
    mockUpdateTag,
  ]) {
    expect(write).not.toHaveBeenCalled();
  }
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("UTC");
    mockGetAccessToken.mockResolvedValue("session-token");
    // The episode the form's URL names is the one its internal ID addresses.
    mockGetEpisode.mockResolvedValue({
      episode: {
        id: "018f0e6a-4000-7000-8000-000000000001",
        publicId: "SeedEPSDAAA1",
        title: "Episode title",
      },
      ok: true,
    });
  });

  const writes = [
    "updateEpisodeScheduleAction",
    "submitEpisodeForReviewAction",
    "decideEpisodeReviewAction",
    "updateEpisodeTitleAction",
    "deleteEpisodeTranslationAction",
    "deleteEpisodeAction",
    "updateEpisodePricingAction",
    "updateEpisodeAvailabilityAction",
    "updateEpisodePurchaseAvailabilityAction",
    "updateEpisodeLayoutAction",
    "replaceEpisodeCreditsAction",
    "updateEpisodeEyeCatchAction",
    "uploadEpisodeEyeCatchAspectImageAction",
    "reorderEpisodeImagesAction",
    "deleteEpisodeImageAction",
    "createEpisodeFreeWindowAction",
    "deleteEpisodeFreeWindowAction",
    "createEpisodeCampaignPriceAction",
    "deleteEpisodeCampaignPriceAction",
  ] as const;

  const run = async (name: (typeof writes)[number]) => {
    const actions = await importActions();

    return name === "reorderEpisodeImagesAction"
      ? await actions.reorderEpisodeImagesAction(everyFieldFormData())
      : await actions[name](null, everyFieldFormData());
  };

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (name) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(run(name)).rejects.toThrow("cross-origin request");

      expectNothingSent();
      expect(mockGetEpisode).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (name) => {
      await endSessionOnce(mockGetAccessToken, mockRedirect);

      await expectSignInRedirect(run(name));

      expectNothingSent();
    }
  );

  it("updateEpisodeEyeCatchAction clearing the image goes to sign-in for a request without a session", async () => {
    await endSessionOnce(mockGetAccessToken, mockRedirect);
    const { updateEpisodeEyeCatchAction } = await import("./eye-catch-actions");
    const formData = everyFieldFormData();
    formData.set("clear_eye_catch_image", "1");

    await expectSignInRedirect(updateEpisodeEyeCatchAction(null, formData));

    expectNothingSent();
  });
});

/**
 * The Actions that write to the episode ID the form carries only once the
 * episode its URL names has been read and has that ID.
 */
const episodeTargetWrites = [
  "updateEpisodeScheduleAction",
  "submitEpisodeForReviewAction",
  "decideEpisodeReviewAction",
  "updateEpisodeTitleAction",
  "deleteEpisodeTranslationAction",
  "deleteEpisodeAction",
  "updateEpisodePricingAction",
  "updateEpisodeAvailabilityAction",
  "updateEpisodePurchaseAvailabilityAction",
  "updateEpisodeLayoutAction",
  "replaceEpisodeCreditsAction",
  "createEpisodeFreeWindowAction",
  "createEpisodeCampaignPriceAction",
] as const;

describe("a save that takes the episode's approval back", () => {
  const REOPENED =
    "Saved. The episode is in review again and will not be published until a Tenant admin approves it.";

  const target = {
    episodeId: "018f0e6a-4000-7000-8000-000000000001",
    tenantId: TENANT_ID,
  };

  beforeEach(() => {
    vi.resetModules();
    answerReviewReopened(true);
    mockReadTenantTimeZone.mockResolvedValue("UTC");
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetEpisode.mockResolvedValue({
      episode: { id: target.episodeId, publicId: "SeedEPSDAAA1" },
      ok: true,
    });

    for (const write of [
      mockUpdateEpisodeTitle,
      mockDeleteEpisodeTranslation,
      mockUpdateEpisodePricing,
      mockUpdateEpisodeAvailability,
      mockUpdateEpisodePurchaseAvailability,
      mockUpdateEpisodeLayout,
      mockReplaceEpisodeCredits,
      mockDeleteEpisodeEyeCatchImage,
      mockUploadEpisodeEyeCatchAspectImage,
      mockReorderEpisodeImages,
      mockDeleteEpisodeImage,
      mockCreateEpisodeFreeWindow,
      mockDeleteEpisodeFreeWindow,
      mockCreateEpisodeCampaignPrice,
      mockDeleteEpisodeCampaignPrice,
    ]) {
      write.mockResolvedValueOnce({ ok: true });
    }
  });

  it.each([
    ["updateEpisodeTitleAction", "?locale=en&review_reopened=1"],
    ["deleteEpisodeTranslationAction", "?review_reopened=1"],
    ["updateEpisodePricingAction", "?review_reopened=1"],
    ["updateEpisodeAvailabilityAction", "?review_reopened=1"],
    ["updateEpisodePurchaseAvailabilityAction", "?review_reopened=1"],
    ["updateEpisodeLayoutAction", "?review_reopened=1"],
    ["replaceEpisodeCreditsAction", "?review_reopened=1"],
    ["createEpisodeFreeWindowAction", "?review_reopened=1"],
    ["createEpisodeCampaignPriceAction", "?review_reopened=1"],
  ] as const)("%s says so on the screen it returns to", async (name, query) => {
    const actions = await importActions();
    await actions[name](null, everyFieldFormData());

    expect(mockWithReviewReopened).toHaveBeenCalledExactlyOnceWith(
      target,
      expect.any(Function)
    );
    expect(mockRedirect).toHaveBeenCalledExactlyOnceWith(
      `/series/SeedSERSAAA1/episodes/SeedEPSDAAA1${query}`
    );
  });

  it.each([
    "updateEpisodeEyeCatchAction",
    "uploadEpisodeEyeCatchAspectImageAction",
    "deleteEpisodeImageAction",
    "deleteEpisodeFreeWindowAction",
    "deleteEpisodeCampaignPriceAction",
  ] as const)("%s says so in its answer", async (name) => {
    const actions = await importActions();
    const formData = everyFieldFormData();
    formData.set("clear_eye_catch_image", "1");

    await expect(actions[name](null, formData)).resolves.toEqual({
      message: REOPENED,
      ok: true,
    });
    expect(mockWithReviewReopened).toHaveBeenCalledExactlyOnceWith(
      target,
      expect.any(Function)
    );
  });

  it("updateEpisodeEyeCatchAction says so for an uploaded image", async () => {
    mockUploadEpisodeEyeCatchImage.mockResolvedValueOnce({
      episode: {
        eyeCatchImageUpdatedAt: "2026-02-01T00:00:00Z",
        eyeCatchImageVariants: [{ variantType: "portrait" }],
      },
      ok: true,
    });

    const { updateEpisodeEyeCatchAction } = await import("./eye-catch-actions");

    await expect(
      updateEpisodeEyeCatchAction(null, everyFieldFormData())
    ).resolves.toEqual({ message: REOPENED, ok: true });
  });

  it("reorderEpisodeImagesAction says so in its answer", async () => {
    const { reorderEpisodeImagesAction } = await import("./image-actions");

    await expect(
      reorderEpisodeImagesAction(everyFieldFormData())
    ).resolves.toEqual({ ok: true, reviewReopened: true });
  });
});

describe("a write whose URL does not name the episode its ID addresses", () => {
  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("UTC");
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const reads = [
    {
      answer: {
        episode: {
          id: "018f0e6a-4000-7000-8000-000000000002",
          publicId: "SeedEPSDAAA1",
          title: "Episode title",
        },
        ok: true,
      },
      message: "Episode ID is missing.",
      read: "the URL names another episode",
    },
    {
      answer: { notFound: true, ok: false },
      message: "Episode ID is missing.",
      read: "the URL names no episode",
    },
    {
      answer: { message: "The episode could not be read.", ok: false },
      message: "The episode could not be read.",
      read: "the episode cannot be read",
    },
  ];

  describe.each(reads)("when $read", ({ answer, message }) => {
    it.each(episodeTargetWrites)("%s is refused", async (name) => {
      mockGetEpisode.mockResolvedValue(answer);
      const actions = await importActions();

      const result = await actions[name](null, everyFieldFormData());

      expect(result).toEqual({ message, ok: false });
      expect(mockGetEpisode).toHaveBeenCalledExactlyOnceWith(
        {
          publicId: "SeedEPSDAAA1",
          seriesPublicId: "SeedSERSAAA1",
          tenantId: TENANT_ID,
        },
        "en"
      );
      expectNothingSent();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });
});

describe("an operator the tenant turns away", () => {
  const loginRedirect = new Error("NEXT_REDIRECT");

  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("UTC");
    mockGetAccessToken.mockResolvedValue("session-token");
    mockVerifyAdminSession.mockRejectedValueOnce(loginRedirect);
  });

  // The tenant is the one the form posted, and the episode it names is read
  // with the service credential, which answers for any tenant.
  it.each(episodeTargetWrites)(
    "%s reads and writes nothing for the tenant",
    async (name) => {
      const actions = await importActions();

      await expect(actions[name](null, everyFieldFormData())).rejects.toBe(
        loginRedirect
      );

      expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);

      for (const call of [
        mockGetEpisode,
        mockUpdateEpisodePublishSchedule,
        mockSubmitEpisodeForReview,
        mockApproveEpisode,
        mockReturnEpisode,
        mockUpdateEpisodeTitle,
        mockDeleteEpisodeTranslation,
        mockDeleteEpisode,
        mockUpdateEpisodePricing,
        mockUpdateEpisodeAvailability,
        mockUpdateEpisodePurchaseAvailability,
        mockUpdateEpisodeLayout,
        mockReplaceEpisodeCredits,
        mockCreateEpisodeFreeWindow,
        mockCreateEpisodeCampaignPrice,
        mockUpdateTag,
        mockRedirect,
      ]) {
        expect(call).not.toHaveBeenCalled();
      }
    }
  );
});
