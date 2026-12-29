import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as AuthSessionModule from "#lib/auth-session";
import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockCreateSeries,
  mockDeleteSeries,
  mockDeleteSeriesTranslation,
  mockGetAccessToken,
  mockGetSeriesForTenant,
  mockReadTenantTimeZone,
  mockRedirect,
  mockSaveSeriesEyeCatchImage,
  mockUpdateSeries,
  mockUpdateSeriesFreeAfterSettings,
  mockUpdateSeriesWaitFreeSettings,
  mockUpdateTag,
  mockUploadSeriesEyeCatchAspectImage,
  mockVerifyAdminSession,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreateSeries: vi.fn(),
  mockDeleteSeries: vi.fn(),
  mockDeleteSeriesTranslation: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetSeriesForTenant: vi.fn(),
  mockReadTenantTimeZone: vi.fn(),
  mockRedirect: vi.fn(),
  mockSaveSeriesEyeCatchImage: vi.fn(),
  mockUpdateSeries: vi.fn(),
  mockUpdateSeriesFreeAfterSettings: vi.fn(),
  mockUpdateSeriesWaitFreeSettings: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUploadSeriesEyeCatchAspectImage: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthSessionModule>()),
  verifyAdminSession: mockVerifyAdminSession,
}));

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

vi.mock("#lib/access-ticket", () => ({
  accessTicketsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:access-tickets`,
}));

vi.mock("#lib/promotion-code", () => ({
  promotionCodesCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:promotion-codes`,
}));

vi.mock("#lib/purchase", () => ({
  purchasesCacheTag: (tenantId: string) => `tenant:${tenantId}:purchases`,
}));

vi.mock("#lib/dashboard", () => ({
  tenantDashboardCacheTag: (tenantId: string) => `tenant:${tenantId}:dashboard`,
}));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/series", () => ({
  createSeries: mockCreateSeries,
  deleteSeries: mockDeleteSeries,
  deleteSeriesTranslation: mockDeleteSeriesTranslation,
  getSeriesForTenant: mockGetSeriesForTenant,
  saveSeriesEyeCatchImage: mockSaveSeriesEyeCatchImage,
  seriesCacheTag: (tenantId: string, publicId: string) =>
    `tenant:${tenantId}:console-series:${publicId}`,
  seriesListCacheTag: (tenantId: string) => `tenant:${tenantId}:console-series`,
  updateSeries: mockUpdateSeries,
  uploadSeriesEyeCatchAspectImage: mockUploadSeriesEyeCatchAspectImage,
}));

vi.mock("#lib/episode-free-window", () => ({
  episodeFreeWindowsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:episode-free-windows`,
}));

vi.mock("#lib/series-free-after", () => ({
  seriesFreeAfterSettingsCacheTag: (tenantId: string, seriesId: string) =>
    `tenant:${tenantId}:series-free-after:${seriesId}`,
  updateSeriesFreeAfterSettings: mockUpdateSeriesFreeAfterSettings,
}));

vi.mock("#lib/series-wait-free", () => ({
  seriesWaitFreeSettingsCacheTag: (tenantId: string, seriesId: string) =>
    `tenant:${tenantId}:series-wait-free:${seriesId}`,
  updateSeriesWaitFreeSettings: mockUpdateSeriesWaitFreeSettings,
}));

vi.mock("#lib/tenant-timezone", () => ({
  readTenantTimeZone: mockReadTenantTimeZone,
}));

/** What the cover image tab posts: the ids, and the image or its removal. */
const eyeCatchFormData = (fields: Record<string, string | File> = {}) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
  formData.set("series_public_id", "SeedSERSAAA1");
  formData.set("clear_eye_catch_image", "0");

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

/** The basic tab's form as it posts a series read at `revision`. */
const basicsFormAt = (revision: string): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
  formData.set("expected_revision", revision);
  formData.set("title", "Series title");
  formData.set("synopsis", "A synopsis");
  formData.set("reading_period_hours", "24");
  formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
  formData.set("status", "ongoing");
  formData.set("age_rating", "all");
  formData.set("availability", "all");
  formData.set("comment_mode", "");
  formData.set("purchase_availability", "");
  formData.set("reading_direction", "rtl");
  formData.set("spread_start_page", "1");

  return formData;
};

const imageFile = () =>
  new File([new Uint8Array([1, 2, 3])], "cover.png", { type: "image/png" });

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("series actions", () => {
  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("Asia/Seoul");
    // `withAdminSessionReauth` resolves the session before the mutation runs;
    // without a token every Action under test would redirect to /login.
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("updating the basics calls the update API even when no image is chosen", async () => {
    mockUpdateSeries.mockResolvedValueOnce({
      ok: true,
      series: {
        creatorCredits: [],
        eyeCatchImageUpdatedAt: "",
        eyeCatchImageVariants: [],
        isPublished: true,
        labelId: "018f0e6a-5000-7000-8000-000000000001",
        labelName: "Label",
        publicId: "SeedSERSAAA1",
        readingPeriodHours: 24,
        synopsis: "A synopsis",
        title: "Series title",
      },
    });

    const { updateSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");
    formData.set("published_at", "2030-01-01T10:00");
    formData.set("rental_period_hours", "48");
    formData.set("bundle_discount_percent", "15");
    formData.set("expected_revision", "7");

    await updateSeriesAction(null, formData);

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      {
        ageRating: "all",
        availability: "all",
        bundleDiscountPercent: 15,
        commentMode: "",
        creatorCredits: [],
        expectedRevision: 7n,
        eyeCatchImageContentType: undefined,
        eyeCatchImageData: undefined,
        genreIds: [],
        id: "018f0e6a-2000-7000-8000-000000000001",
        isPublished: true,
        labelId: "018f0e6a-5000-7000-8000-000000000001",
        // "2030-01-01T10:00" is a zone-less wall clock, read in the tenant zone
        // (Asia/Seoul here) — never as the server process's local zone.
        publishedAt: "2030-01-01T01:00:00Z",
        purchaseAvailability: "",
        readingDirection: "rtl",
        readingPeriodHours: 24,
        rentalPeriodHours: 48,
        scheduleWeekdays: [],
        spreadStartIndex: 1,
        status: "ongoing",
        synopsis: "A synopsis",
        tagNames: [],
        tenantId: TENANT_ID,
        title: "Series title",
      },
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith("/series/SeedSERSAAA1?updated=1");
  });

  it.each([
    {
      expected: { isPublished: true, publishedAt: "2030-01-01T01:00:00Z" },
      name: "published when a publication time is set",
      publishedAt: "2030-01-01T10:00",
    },
    {
      expected: { isPublished: false, publishedAt: "" },
      name: "unpublished when the publication time is empty",
      publishedAt: "",
    },
  ])(
    "creating and updating a series send it as $name",
    async ({ expected, publishedAt }) => {
      const saved = { ok: true, series: { publicId: "SeedSERSAAA1" } };
      mockCreateSeries.mockResolvedValueOnce(saved);
      mockUpdateSeries.mockResolvedValueOnce(saved);

      const { createSeriesAction, updateSeriesAction } =
        await import("./actions");

      const formData = basicsFormAt("7");
      formData.set("published_at", publishedAt);

      await createSeriesAction(null, formData);
      await updateSeriesAction(null, formData);

      expect(mockCreateSeries).toHaveBeenCalledWith(
        expect.objectContaining(expected),
        "en"
      );
      expect(mockUpdateSeries).toHaveBeenCalledWith(
        expect.objectContaining(expected),
        "en"
      );
    }
  );

  it("updating the basics clears every read that shows the series' title", async () => {
    mockUpdateSeries.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1", title: "Renamed series" },
    });

    const { updateSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
    formData.set("title", "Renamed series");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "1");

    await updateSeriesAction(null, formData);

    // The access ticket and purchase lists name the series each row belongs
    // to, and the promotion code list the series a code applies to.
    expect(mockUpdateTag.mock.calls).toEqual([
      [`tenant:${TENANT_ID}:console-series:SeedSERSAAA1`],
      [`tenant:${TENANT_ID}:console-series`],
      [`tenant:${TENANT_ID}:dashboard`],
      [`tenant:${TENANT_ID}:access-tickets`],
      [`tenant:${TENANT_ID}:purchases`],
      [`tenant:${TENANT_ID}:promotion-codes`],
    ]);
    expect(mockRedirect).toHaveBeenCalledWith("/series/SeedSERSAAA1?updated=1");
  });

  it("a basics save from a screen another save has moved past keeps the form with the refusal", async () => {
    mockUpdateSeries.mockResolvedValueOnce({
      changed: true,
      message:
        "This series changed elsewhere while this page was open, so your changes were not saved. Reload the page and make them again.",
      ok: false,
    });

    const { updateSeriesAction } = await import("./actions");
    const result = await updateSeriesAction(null, basicsFormAt("3"));

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 3n }),
      "en"
    );
    expect(result).toEqual({
      message:
        "This series changed elsewhere while this page was open, so your changes were not saved. Reload the page and make them again.",
      ok: false,
    });
    // A save made without this console, through an API key, leaves the
    // console's reads of a series that is not on the site as they were, and
    // the reload would read the refused revision back.
    expect(mockUpdateTag.mock.calls).toEqual([
      [`tenant:${TENANT_ID}:console-series`],
    ]);
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("updating the basics stays on the form and clears no tag when the API refuses the save", async () => {
    mockUpdateSeries.mockResolvedValueOnce({
      message: "Could not save the series. Please try again later.",
      ok: false,
    });

    const { updateSeriesAction } = await import("./actions");
    const result = await updateSeriesAction(null, basicsFormAt("3"));

    expect(result).toEqual({
      message: "Could not save the series. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  // A form rendered from a series the previous release's server answered
  // holds no revision, and a save from it states none.
  it("a basics save without a revision states none", async () => {
    mockUpdateSeries.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1" },
    });

    const { updateSeriesAction } = await import("./actions");
    await updateSeriesAction(null, basicsFormAt(""));

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 0n }),
      "en"
    );
  });

  it("refuses a revision that is not one the form could have been read at", async () => {
    const { updateSeriesAction } = await import("./actions");
    const result = await updateSeriesAction(null, basicsFormAt("-1"));

    expect(result).toEqual({
      fieldErrors: {
        expected_revision: "Reload the page and make the change again.",
      },
      message: "Reload the page and make the change again.",
      ok: false,
    });
    expect(mockUpdateSeries).not.toHaveBeenCalled();
  });

  it("updating the basics sends an offset-bearing published_at as the same instant", async () => {
    mockUpdateSeries.mockResolvedValueOnce({
      ok: true,
      series: {
        creatorCredits: [],
        eyeCatchImageUpdatedAt: "",
        eyeCatchImageVariants: [],
        isPublished: true,
        labelId: "018f0e6a-5000-7000-8000-000000000001",
        labelName: "Label",
        publicId: "SeedSERSAAA1",
        readingPeriodHours: 24,
        synopsis: "A synopsis",
        title: "Series title",
      },
    });

    const { updateSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");
    formData.set("published_at", "2030-01-01T10:00:00-08:00");

    await updateSeriesAction(null, formData);

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ publishedAt: "2030-01-01T18:00:00Z" }),
      "en"
    );
  });

  it("updating the basics refuses a publication date while the tenant time zone cannot be read", async () => {
    mockReadTenantTimeZone.mockResolvedValue(null);

    const { updateSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");
    formData.set("published_at", "2030-01-01T10:00");

    const result = await updateSeriesAction(null, formData);

    expect(result).toEqual(
      expect.objectContaining({
        message:
          "Could not load the time zone, so nothing was saved. Please try again later.",
        ok: false,
      })
    );
    expect(mockUpdateSeries).not.toHaveBeenCalled();
  });

  it("updating the basics reads the datetime-local wall clock in the tenant time zone", async () => {
    mockReadTenantTimeZone.mockResolvedValue("America/Los_Angeles");
    mockUpdateSeries.mockResolvedValueOnce({
      ok: true,
      series: {
        creatorCredits: [],
        eyeCatchImageUpdatedAt: "",
        eyeCatchImageVariants: [],
        isPublished: true,
        labelId: "018f0e6a-5000-7000-8000-000000000001",
        labelName: "Label",
        publicId: "SeedSERSAAA1",
        readingPeriodHours: 24,
        synopsis: "A synopsis",
        title: "Series title",
      },
    });

    const { updateSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");
    formData.set("published_at", "2030-01-01T10:00");

    await updateSeriesAction(null, formData);

    // PST (UTC-8) in January — 10:00 in Los Angeles is 18:00Z.
    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ publishedAt: "2030-01-01T18:00:00Z" }),
      "en"
    );
    expect(mockReadTenantTimeZone).toHaveBeenCalledWith(TENANT_ID);
    // The screen has no client-side refresh of its own, so clearing this tag is
    // what puts the saved series back on the page.
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series:SeedSERSAAA1`
    );
    // And clearing the list tag is what puts it back on `/series`, which reads
    // its rows from a cache entry the per-series tag does not reach.
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series`
    );
    // The dashboard counts published series and names the series each queued
    // episode belongs to, so a publish or a retitle changes what it shows.
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:dashboard`);
  });

  it("updating the basics rejects a published_at that cannot be read as a date and time", async () => {
    const { updateSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");
    formData.set("published_at", "2030-01-01");

    const result = await updateSeriesAction(null, formData);

    expect(result).toEqual({
      fieldErrors: {
        published_at: "The publication date and time is invalid.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateSeries).not.toHaveBeenCalled();
  });

  it("updating the cover image returns an error when neither an image nor a removal is given", async () => {
    const { updateSeriesEyeCatchAction } = await import("./actions");

    const result = await updateSeriesEyeCatchAction(null, eyeCatchFormData());

    expect(result).toEqual({
      message: "Select an image or choose to remove it.",
      ok: false,
    });
    expect(mockSaveSeriesEyeCatchImage).not.toHaveBeenCalled();
  });

  it("creating a series clears the list tag so the new row is on /series at once", async () => {
    mockCreateSeries.mockResolvedValueOnce({
      ok: true,
      series: {
        creatorCredits: [],
        eyeCatchImageUpdatedAt: "",
        eyeCatchImageVariants: [],
        isPublished: false,
        labelId: "018f0e6a-5000-7000-8000-000000000001",
        labelName: "Label",
        publicId: "SeedSERSAAA1",
        readingPeriodHours: 24,
        synopsis: "A synopsis",
        title: "Series title",
      },
    });

    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    await createSeriesAction(null, formData);

    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:dashboard`);
    expect(mockRedirect).toHaveBeenCalledWith("/series/SeedSERSAAA1?created=1");
  });

  it("creating a series stays on the form and clears no tag when the API refuses it", async () => {
    mockCreateSeries.mockResolvedValueOnce({
      message: "Could not save the series. Please try again later.",
      ok: false,
    });

    const { createSeriesAction } = await import("./actions");
    const result = await createSeriesAction(null, basicsFormAt(""));

    expect(result).toEqual({
      message: "Could not save the series. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("sends the classification the form posted", async () => {
    mockCreateSeries.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1" },
    });

    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "hiatus");
    formData.set("age_rating", "r18");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");
    formData.append("schedule_weekdays", "5");
    formData.append("schedule_weekdays", "1");
    formData.append("genre_ids", "018f0e6a-6000-7000-8000-000000000001");
    formData.append("genre_ids", "018f0e6a-6000-7000-8000-000000000002");
    formData.append("tag_names", " Fantasy ");
    formData.append("tag_names", "");

    await createSeriesAction(null, formData);

    expect(mockCreateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        ageRating: "r18",
        genreIds: [
          "018f0e6a-6000-7000-8000-000000000001",
          "018f0e6a-6000-7000-8000-000000000002",
        ],
        // Ascending, so the stored schedule does not depend on the order the
        // checkboxes happened to be ticked in.
        scheduleWeekdays: [1, 5],
        status: "hiatus",
        tagNames: ["Fantasy"],
      }),
      "en"
    );
  });

  it("drops a weekday that is not one of the seven", async () => {
    mockCreateSeries.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1" },
    });

    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");
    formData.append("schedule_weekdays", "7");
    // An empty value would be Sunday if it were read with `Number`.
    formData.append("schedule_weekdays", "");
    formData.append("schedule_weekdays", "3");
    formData.append("schedule_weekdays", "3");

    await createSeriesAction(null, formData);

    expect(mockCreateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ scheduleWeekdays: [3] }),
      "en"
    );
  });

  it("refuses more tags than a series can carry", async () => {
    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    for (let index = 0; index <= 20; index += 1) {
      formData.append("tag_names", `tag-${index}`);
    }

    const result = await createSeriesAction(null, formData);

    expect(result).toEqual({
      fieldErrors: { tag_names: "A series can carry at most 20 tags." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateSeries).not.toHaveBeenCalled();
  });

  // A series that states a mode of its own posts it like any other field, and
  // the empty value above is the series stating none.
  it("sends the comment mode the series states", async () => {
    mockCreateSeries.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1" },
    });

    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "approval_required");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    await createSeriesAction(null, formData);

    expect(mockCreateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ commentMode: "approval_required" }),
      "en"
    );
  });

  it("refuses a comment mode the form could not have offered", async () => {
    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "moderated");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    const result = await createSeriesAction(null, formData);

    expect(result).toEqual({
      fieldErrors: {
        comment_mode: "Select how comments on this series are published.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateSeries).not.toHaveBeenCalled();
  });

  it("sends the surfaces the series is shown on", async () => {
    mockUpdateSeries.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1" },
    });

    const { updateSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "app");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    await updateSeriesAction(null, formData);

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ availability: "app" }),
      "en"
    );
  });

  it("refuses surfaces the form could not have offered", async () => {
    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    const result = await createSeriesAction(null, formData);

    expect(result).toEqual({
      fieldErrors: { availability: "Choose where the series is shown." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateSeries).not.toHaveBeenCalled();
  });

  it("updating the cover image clears the series' reads when the upload came back without generated images", async () => {
    mockSaveSeriesEyeCatchImage.mockResolvedValueOnce({
      ok: true,
      series: {
        eyeCatchImageUpdatedAt: "2026-09-24T00:00:00Z",
        eyeCatchImageVariants: [],
        publicId: "SeedSERSAAA1",
      },
    });

    const { updateSeriesEyeCatchAction } = await import("./actions");

    const result = await updateSeriesEyeCatchAction(
      null,
      eyeCatchFormData({ eye_catch_image: imageFile() })
    );

    expect(result).toEqual({
      message:
        "The upload was accepted, but generated images could not be confirmed. Please try again.",
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series:SeedSERSAAA1`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series`
    );
  });

  it("updating the cover image clears the series' reads when the upload left the saved timestamp where it was", async () => {
    mockSaveSeriesEyeCatchImage.mockResolvedValueOnce({
      ok: true,
      series: {
        eyeCatchImageUpdatedAt: "2026-09-23T00:00:00Z",
        eyeCatchImageVariants: [{ url: "https://cdn.example.com/square.webp" }],
        publicId: "SeedSERSAAA1",
      },
    });

    const { updateSeriesEyeCatchAction } = await import("./actions");

    const result = await updateSeriesEyeCatchAction(
      null,
      eyeCatchFormData({
        current_eye_catch_image_updated_at: "2026-09-23T00:00:00Z",
        eye_catch_image: imageFile(),
      })
    );

    expect(result).toEqual({
      message:
        "The upload has not been applied. Select the image again and try again.",
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series:SeedSERSAAA1`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series`
    );
  });

  // A title, a credit, or a publication saved from another tab after the cover
  // image tab was opened would be undone by a save that sent them back as the
  // tab rendered them.
  it("updating the cover image sends the image and the ids, and nothing else about the series", async () => {
    mockSaveSeriesEyeCatchImage.mockResolvedValueOnce({
      ok: true,
      series: {
        eyeCatchImageUpdatedAt: "2026-09-24T00:00:00Z",
        eyeCatchImageVariants: [{ url: "https://cdn.example.com/square.webp" }],
        publicId: "SeedSERSAAA1",
      },
    });

    const { updateSeriesEyeCatchAction } = await import("./actions");
    const formData = eyeCatchFormData({ eye_catch_image: imageFile() });
    // What the tab posted before it sent the image alone.
    formData.set("title", "Title as the tab rendered it");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("is_published", "on");
    formData.set("creator_credits", "[]");

    const result = await updateSeriesEyeCatchAction(null, formData);

    expect(result).toEqual({
      message: "Cover image updated.",
      ok: true,
    });
    expect(mockSaveSeriesEyeCatchImage).toHaveBeenCalledWith(
      {
        id: "018f0e6a-2000-7000-8000-000000000001",
        image: { contentType: "image/png", data: new Uint8Array([1, 2, 3]) },
        publicId: "SeedSERSAAA1",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateSeries).not.toHaveBeenCalled();
  });

  it.each([
    ["uploading", { eye_catch_image: imageFile() }],
    ["removing", { clear_eye_catch_image: "1" }],
  ])(
    "%s the cover image passes on the API's refusal and clears no tag",
    async (_, fields) => {
      mockSaveSeriesEyeCatchImage.mockResolvedValueOnce({
        message: "Could not save the series. Please try again later.",
        ok: false,
      });

      const { updateSeriesEyeCatchAction } = await import("./actions");

      const result = await updateSeriesEyeCatchAction(
        null,
        eyeCatchFormData(fields)
      );

      expect(result).toEqual({
        message: "Could not save the series. Please try again later.",
        ok: false,
      });
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it("removing the cover image sends the ids and no image", async () => {
    mockSaveSeriesEyeCatchImage.mockResolvedValueOnce({
      ok: true,
      series: { eyeCatchImageVariants: [], publicId: "SeedSERSAAA1" },
    });

    const { updateSeriesEyeCatchAction } = await import("./actions");

    const result = await updateSeriesEyeCatchAction(
      null,
      eyeCatchFormData({ clear_eye_catch_image: "1" })
    );

    expect(result?.ok).toBe(true);
    expect(mockSaveSeriesEyeCatchImage).toHaveBeenCalledWith(
      {
        id: "018f0e6a-2000-7000-8000-000000000001",
        image: null,
        publicId: "SeedSERSAAA1",
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it("sends where the series' episodes are sold", async () => {
    mockUpdateSeries.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1" },
    });

    const { updateSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "web");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    await updateSeriesAction(null, formData);

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ purchaseAvailability: "web" }),
      "en"
    );
  });

  // A save that named no place of sale would otherwise put the series back on
  // the tenant's default without anyone choosing that.
  it("refuses a save that says nothing about where the series is sold", async () => {
    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    const result = await createSeriesAction(null, formData);

    expect(result).toEqual({
      fieldErrors: {
        purchase_availability:
          "Choose where the series is sold, or follow the tenant setting.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateSeries).not.toHaveBeenCalled();
  });

  // The form counts pages from 1 and the API indexes them from 0.
  it("sends the layout the series states, with the page turned into an index", async () => {
    mockUpdateSeries.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1" },
    });

    const { updateSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "ltr");
    formData.set("spread_start_page", "1");

    await updateSeriesAction(null, formData);

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        readingDirection: "ltr",
        spreadStartIndex: 0,
      }),
      "en"
    );
  });

  // `UpdateSeries` stores the default for a direction left out, so a save that
  // arrived without one would turn a left-to-right work back around.
  it("refuses a save that carries no reading direction", async () => {
    const { updateSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("spread_start_page", "2");

    const result = await updateSeriesAction(null, formData);

    expect(result).toEqual({
      fieldErrors: { reading_direction: "Select a reading direction." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateSeries).not.toHaveBeenCalled();
  });

  it.each(["", "0", "1.5", "-1", "two"])(
    "refuses %j as the page spreads start at",
    async (page) => {
      const { createSeriesAction } = await import("./actions");
      const formData = new FormData();
      formData.set("tenant_id", TENANT_ID);
      formData.set("title", "Series title");
      formData.set("synopsis", "A synopsis");
      formData.set("reading_period_hours", "24");
      formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
      formData.set("status", "ongoing");
      formData.set("age_rating", "all");
      formData.set("availability", "all");
      formData.set("comment_mode", "");
      formData.set("purchase_availability", "");
      formData.set("reading_direction", "rtl");
      formData.set("spread_start_page", page);

      const result = await createSeriesAction(null, formData);

      expect(result).toEqual({
        fieldErrors: {
          spread_start_page:
            "Enter the page spreads start at as a whole number of 1 or more.",
        },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockCreateSeries).not.toHaveBeenCalled();
    }
  );

  it("sends the credit list the form posted, in the order it posted it", async () => {
    mockCreateSeries.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1" },
    });

    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");
    // One person credited twice under two roles, which is what the pair being
    // the identity of a credit allows.
    formData.set(
      "creator_credits",
      JSON.stringify([
        {
          creatorId: "018f0e6a-7000-7000-8000-000000000001",
          roleId: "018f0e6a-8000-7000-8000-000000000001",
          shareBps: 3000,
        },
        {
          creatorId: "018f0e6a-7000-7000-8000-000000000001",
          roleId: "018f0e6a-8000-7000-8000-000000000002",
          shareBps: 2000,
        },
        {
          creatorId: "018f0e6a-7000-7000-8000-000000000002",
          roleId: "018f0e6a-8000-7000-8000-000000000002",
          shareBps: 0,
        },
      ])
    );

    await createSeriesAction(null, formData);

    expect(mockCreateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        creatorCredits: [
          {
            creatorId: "018f0e6a-7000-7000-8000-000000000001",
            roleId: "018f0e6a-8000-7000-8000-000000000001",
            shareBps: 3000,
          },
          {
            creatorId: "018f0e6a-7000-7000-8000-000000000001",
            roleId: "018f0e6a-8000-7000-8000-000000000002",
            shareBps: 2000,
          },
          {
            creatorId: "018f0e6a-7000-7000-8000-000000000002",
            roleId: "018f0e6a-8000-7000-8000-000000000002",
            shareBps: 0,
          },
        ],
      }),
      "en"
    );
  });

  // A save replaces every credit the series holds, so a half-read list is
  // refused rather than compacted into the rows that happened to parse.
  it("refuses a credit that names no role", async () => {
    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");
    formData.set(
      "creator_credits",
      JSON.stringify([
        {
          creatorId: "018f0e6a-7000-7000-8000-000000000001",
          roleId: "",
          shareBps: 0,
        },
      ])
    );

    const result = await createSeriesAction(null, formData);

    expect(result).toEqual({
      fieldErrors: {
        creator_credits: "Every author credit needs an author and a role.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateSeries).not.toHaveBeenCalled();
  });

  // The list replaces every credit, so a missing share is refused rather than
  // read as 0, which would stop paying the person without anyone choosing to.
  it("refuses a credit that states no share", async () => {
    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");
    formData.set(
      "creator_credits",
      JSON.stringify([
        {
          creatorId: "018f0e6a-7000-7000-8000-000000000001",
          roleId: "018f0e6a-8000-7000-8000-000000000001",
        },
      ])
    );

    const result = await createSeriesAction(null, formData);

    expect(result).toMatchObject({ ok: false });
    expect(mockCreateSeries).not.toHaveBeenCalled();
  });

  it("refuses a status the form could not have offered", async () => {
    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "cancelled");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    const result = await createSeriesAction(null, formData);

    expect(result).toEqual({
      fieldErrors: { status: "Select a serialization status." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateSeries).not.toHaveBeenCalled();
  });

  it("sends the bundle discount a new series takes off the rest of it", async () => {
    mockCreateSeries.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1" },
    });

    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("bundle_discount_percent", "99");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    await createSeriesAction(null, formData);

    expect(mockCreateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ bundleDiscountPercent: 99 }),
      "en"
    );
  });

  // 100 would sell the rest of the series for nothing, which the API refuses
  // with a message that names no field of the form.
  it.each(["100", "-1"])("refuses a bundle discount of %s", async (percent) => {
    const { createSeriesAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("title", "Series title");
    formData.set("synopsis", "A synopsis");
    formData.set("reading_period_hours", "24");
    formData.set("bundle_discount_percent", percent);
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    const result = await createSeriesAction(null, formData);

    expect(result).toEqual({
      fieldErrors: {
        bundle_discount_percent:
          "Bundle discount must be a whole number from 0 to 99.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateSeries).not.toHaveBeenCalled();
  });
});

describe("updateSeriesWaitFreeSettingsAction", () => {
  const SERIES_ID = "018f0e6a-2000-7000-8000-000000000001";

  const waitFreeFormData = (fields: Record<string, string>) => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", SERIES_ID);
    formData.set("series_public_id", "SeedSERSAAA1");
    formData.set("recharge_hours", "23");
    formData.set("access_hours", "72");
    formData.set("excluded_latest_count", "1");

    for (const [name, value] of Object.entries(fields)) {
      formData.set(name, value);
    }

    return formData;
  };

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("saves the rule and returns to the series with a notice", async () => {
    mockUpdateSeriesWaitFreeSettings.mockResolvedValueOnce({
      ok: true,
      settings: {
        accessHours: 72,
        enabled: true,
        excludedLatestCount: 1,
        rechargeHours: 23,
      },
    });

    const { updateSeriesWaitFreeSettingsAction } = await import("./actions");
    await updateSeriesWaitFreeSettingsAction(
      null,
      waitFreeFormData({ enabled: "on" })
    );

    expect(mockUpdateSeriesWaitFreeSettings).toHaveBeenCalledWith(
      {
        accessHours: 72,
        enabled: true,
        excludedLatestCount: 1,
        rechargeHours: 23,
        seriesId: SERIES_ID,
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag.mock.calls).toEqual([
      [`tenant:${TENANT_ID}:series-wait-free:${SERIES_ID}`],
    ]);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1?wait_free_updated=1"
    );
  });

  // An unchecked switch posts nothing, which is the rule turned off rather
  // than a field left out.
  it("reads a missing switch as the rule turned off", async () => {
    mockUpdateSeriesWaitFreeSettings.mockResolvedValueOnce({
      ok: true,
      settings: {
        accessHours: 72,
        enabled: false,
        excludedLatestCount: 1,
        rechargeHours: 23,
      },
    });

    const { updateSeriesWaitFreeSettingsAction } = await import("./actions");
    await updateSeriesWaitFreeSettingsAction(null, waitFreeFormData({}));

    expect(mockUpdateSeriesWaitFreeSettings).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
      "en"
    );
  });

  it.each([
    [
      "recharge_hours",
      "0",
      "Enter the hours until the next ticket as a whole number from 1 to 8,760.",
    ],
    [
      "recharge_hours",
      "8761",
      "Enter the hours until the next ticket as a whole number from 1 to 8,760.",
    ],
    [
      "access_hours",
      "",
      "Enter the hours an episode stays open as a whole number from 1 to 8,760.",
    ],
    [
      "access_hours",
      "1.5",
      "Enter the hours an episode stays open as a whole number from 1 to 8,760.",
    ],
    [
      "excluded_latest_count",
      "-1",
      "Enter the number of newest episodes as a whole number, 0 or more.",
    ],
  ])(
    "refuses %s=%j next to the field without calling the API",
    async (name, value, message) => {
      const { updateSeriesWaitFreeSettingsAction } = await import("./actions");

      const result = await updateSeriesWaitFreeSettingsAction(
        null,
        waitFreeFormData({ [name]: value })
      );

      expect(result).toEqual({
        fieldErrors: { [name]: message },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockUpdateSeriesWaitFreeSettings).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it("keeps the form open with the API's wording when the save fails", async () => {
    mockUpdateSeriesWaitFreeSettings.mockResolvedValueOnce({
      message: "Could not save the free-if-you-wait settings.",
      ok: false,
    });

    const { updateSeriesWaitFreeSettingsAction } = await import("./actions");

    const result = await updateSeriesWaitFreeSettingsAction(
      null,
      waitFreeFormData({ enabled: "on" })
    );

    expect(result).toEqual({
      message: "Could not save the free-if-you-wait settings.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("updateSeriesFreeAfterSettingsAction", () => {
  const SERIES_ID = "018f0e6a-2000-7000-8000-000000000001";

  const freeAfterFormData = (fields: Record<string, string>) => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", SERIES_ID);
    formData.set("series_public_id", "SeedSERSAAA1");
    formData.set("days_after_publication", "30");
    formData.set("excluded_latest_count", "2");

    for (const [name, value] of Object.entries(fields)) {
      formData.set(name, value);
    }

    return formData;
  };

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("saves the rule and returns to the series with a notice", async () => {
    mockUpdateSeriesFreeAfterSettings.mockResolvedValueOnce({
      ok: true,
      settings: {
        daysAfterPublication: 30,
        enabled: true,
        excludedLatestCount: 2,
      },
    });

    const { updateSeriesFreeAfterSettingsAction } = await import("./actions");
    await updateSeriesFreeAfterSettingsAction(
      null,
      freeAfterFormData({ enabled: "on" })
    );

    expect(mockUpdateSeriesFreeAfterSettings).toHaveBeenCalledWith(
      {
        daysAfterPublication: 30,
        enabled: true,
        excludedLatestCount: 2,
        seriesId: SERIES_ID,
        tenantId: TENANT_ID,
      },
      "en"
    );
    // The save removes the periods the rule no longer covers.
    expect(mockUpdateTag.mock.calls).toEqual([
      [`tenant:${TENANT_ID}:series-free-after:${SERIES_ID}`],
      [`tenant:${TENANT_ID}:episode-free-windows`],
    ]);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1?free_after_updated=1"
    );
  });

  // An unchecked switch posts nothing, which is the rule turned off rather
  // than a field left out.
  it("reads a missing switch as the rule turned off", async () => {
    mockUpdateSeriesFreeAfterSettings.mockResolvedValueOnce({
      ok: true,
      settings: {
        daysAfterPublication: 30,
        enabled: false,
        excludedLatestCount: 2,
      },
    });

    const { updateSeriesFreeAfterSettingsAction } = await import("./actions");
    await updateSeriesFreeAfterSettingsAction(null, freeAfterFormData({}));

    expect(mockUpdateSeriesFreeAfterSettings).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
      "en"
    );
  });

  it.each([
    [
      "days_after_publication",
      "0",
      "Enter the days after publication as a whole number from 1 to 3,650.",
    ],
    [
      "days_after_publication",
      "3651",
      "Enter the days after publication as a whole number from 1 to 3,650.",
    ],
    [
      "days_after_publication",
      "",
      "Enter the days after publication as a whole number from 1 to 3,650.",
    ],
    [
      "excluded_latest_count",
      "-1",
      "Enter the number of newest episodes that stay priced as a whole number, 0 or more.",
    ],
    [
      "excluded_latest_count",
      "1.5",
      "Enter the number of newest episodes that stay priced as a whole number, 0 or more.",
    ],
  ])(
    "refuses %s=%j next to the field without calling the API",
    async (name, value, message) => {
      const { updateSeriesFreeAfterSettingsAction } = await import("./actions");

      const result = await updateSeriesFreeAfterSettingsAction(
        null,
        freeAfterFormData({ [name]: value })
      );

      expect(result).toEqual({
        fieldErrors: { [name]: message },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockUpdateSeriesFreeAfterSettings).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it("keeps the form open with the API's wording when the save fails", async () => {
    mockUpdateSeriesFreeAfterSettings.mockResolvedValueOnce({
      message: "Could not save the free-after settings.",
      ok: false,
    });

    const { updateSeriesFreeAfterSettingsAction } = await import("./actions");

    const result = await updateSeriesFreeAfterSettingsAction(
      null,
      freeAfterFormData({ enabled: "on" })
    );

    expect(result).toEqual({
      message: "Could not save the free-after settings.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

/** The translation delete form, which names the series by its public id alone. */
const deleteForm = (translationLocale: string): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("series_public_id", "SeedSERSAAA1");
  formData.set("translation_locale", translationLocale);

  return formData;
};

describe("a series' title and synopsis per language", () => {
  const SERIES_ID = "018f0e6a-2000-7000-8000-000000000001";

  /** The basic tab's form as the English tab posts it. */
  const basicsForm = (translationLocale: string): FormData => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", SERIES_ID);
    formData.set("translation_locale", translationLocale);
    formData.set("title", "Sea Breeze and Letterpress");
    formData.set("synopsis", "A print shop by the sea.");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");

    return formData;
  };

  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("Asia/Seoul");
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("saves the title and synopsis in the language of the tab the form is on, and returns to that tab", async () => {
    mockUpdateSeries.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1" },
    });

    const { updateSeriesAction } = await import("./actions");
    await updateSeriesAction(null, basicsForm("en"));

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        id: SERIES_ID,
        synopsis: "A print shop by the sea.",
        title: "Sea Breeze and Letterpress",
        translationLocale: "en",
      }),
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series:SeedSERSAAA1`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series`
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1?locale=en&updated=1"
    );
  });

  it("refuses a language this build serves no catalog for", async () => {
    const { updateSeriesAction } = await import("./actions");
    const result = await updateSeriesAction(null, basicsForm("xx"));

    expect(result).toEqual({
      fieldErrors: { translation_locale: "Choose a supported language." },
      message: "Choose a supported language.",
      ok: false,
    });
    expect(mockUpdateSeries).not.toHaveBeenCalled();
  });

  it("deletes one language's translation and opens the series on another", async () => {
    mockGetSeriesForTenant.mockResolvedValueOnce({
      ok: true,
      series: { id: SERIES_ID, publicId: "SeedSERSAAA1" },
    });
    mockDeleteSeriesTranslation.mockResolvedValueOnce({ ok: true });

    const { deleteSeriesTranslationAction } = await import("./actions");
    await deleteSeriesTranslationAction(null, deleteForm("en"));

    // The tenant the client named is confirmed before the series is read with
    // the service credential.
    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockGetSeriesForTenant).toHaveBeenCalledWith(
      { publicId: "SeedSERSAAA1", tenantId: TENANT_ID },
      "en"
    );
    expect(mockDeleteSeriesTranslation).toHaveBeenCalledWith(
      { id: SERIES_ID, tenantId: TENANT_ID, translationLocale: "en" },
      "en"
    );
    // The access tickets, the purchases, and the promotion codes name the
    // series in the title the deleted translation may have given them.
    expect(mockUpdateTag.mock.calls).toEqual([
      [`tenant:${TENANT_ID}:console-series:SeedSERSAAA1`],
      [`tenant:${TENANT_ID}:console-series`],
      [`tenant:${TENANT_ID}:dashboard`],
      [`tenant:${TENANT_ID}:access-tickets`],
      [`tenant:${TENANT_ID}:purchases`],
      [`tenant:${TENANT_ID}:promotion-codes`],
    ]);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1?translation_deleted=1"
    );
  });

  // The id the API deletes by is read back from the public id the caches and
  // the redirect use, so a record id posted beside it cannot point elsewhere.
  it("deletes the translation of the series the public id names, whatever record id the form also carries", async () => {
    mockGetSeriesForTenant.mockResolvedValueOnce({
      ok: true,
      series: { id: SERIES_ID, publicId: "SeedSERSAAA1" },
    });
    mockDeleteSeriesTranslation.mockResolvedValueOnce({ ok: true });

    const { deleteSeriesTranslationAction } = await import("./actions");
    const formData = deleteForm("en");
    formData.set("series_id", "018f0e6a-2000-7000-8000-0000000000ff");
    await deleteSeriesTranslationAction(null, formData);

    expect(mockDeleteSeriesTranslation).toHaveBeenCalledWith(
      { id: SERIES_ID, tenantId: TENANT_ID, translationLocale: "en" },
      "en"
    );
  });

  it("refuses to delete when the series the public id names is not found", async () => {
    mockGetSeriesForTenant.mockResolvedValueOnce({ notFound: true, ok: false });

    const { deleteSeriesTranslationAction } = await import("./actions");
    const result = await deleteSeriesTranslationAction(null, deleteForm("en"));

    expect(result).toEqual({
      message: "The series could not be found. Reload the page and try again.",
      ok: false,
    });
    expect(mockDeleteSeriesTranslation).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("keeps the screen with the API's wording when the delete is refused", async () => {
    mockGetSeriesForTenant.mockResolvedValueOnce({
      ok: true,
      series: { id: SERIES_ID, publicId: "SeedSERSAAA1" },
    });
    mockDeleteSeriesTranslation.mockResolvedValueOnce({
      message:
        "A series keeps at least one translation, so its last one cannot be deleted.",
      ok: false,
    });

    const { deleteSeriesTranslationAction } = await import("./actions");
    const result = await deleteSeriesTranslationAction(null, deleteForm("ja"));

    expect(result).toEqual({
      message:
        "A series keeps at least one translation, so its last one cannot be deleted.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("reads the series and deletes no translation for an operator the tenant turns away", async () => {
    const loginRedirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminSession.mockRejectedValueOnce(loginRedirect);

    const { deleteSeriesTranslationAction } = await import("./actions");

    await expect(
      deleteSeriesTranslationAction(null, deleteForm("en"))
    ).rejects.toBe(loginRedirect);

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockGetSeriesForTenant).not.toHaveBeenCalled();
    expect(mockDeleteSeriesTranslation).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("deleteSeriesAction", () => {
  const SERIES_ID = "018f0e6a-2000-7000-8000-000000000001";

  const deleteSeriesForm = (titleConfirmation: string): FormData => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", SERIES_ID);
    formData.set("series_public_id", "SeedSERSAAA1");
    formData.set("title_confirmation", titleConfirmation);

    return formData;
  };

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetSeriesForTenant.mockResolvedValue({
      ok: true,
      series: {
        id: SERIES_ID,
        publicId: "SeedSERSAAA1",
        title: "Sea Breeze and Letterpress",
      },
    });
  });

  it("refuses a title that is not the series' without calling the API", async () => {
    const { deleteSeriesAction } = await import("./actions");

    const result = await deleteSeriesAction(
      null,
      deleteSeriesForm("Sea Breeze and Letterpress ")
    );

    expect(result).toEqual({
      message: "The title entered is not this series' title.",
      ok: false,
    });
    expect(mockDeleteSeries).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a series the URL does not name", async () => {
    mockGetSeriesForTenant.mockResolvedValueOnce({
      ok: true,
      series: {
        id: "018f0e6a-2000-7000-8000-000000000002",
        publicId: "SeedSERSAAA1",
        title: "Sea Breeze and Letterpress",
      },
    });

    const { deleteSeriesAction } = await import("./actions");

    const result = await deleteSeriesAction(
      null,
      deleteSeriesForm("Sea Breeze and Letterpress")
    );

    expect(result).toEqual({
      message:
        "This screen no longer matches the series. Reload the page and try again.",
      ok: false,
    });
    expect(mockDeleteSeries).not.toHaveBeenCalled();
  });

  it("says a series deleted already is gone", async () => {
    mockGetSeriesForTenant.mockResolvedValueOnce({ notFound: true, ok: false });

    const { deleteSeriesAction } = await import("./actions");

    const result = await deleteSeriesAction(
      null,
      deleteSeriesForm("Sea Breeze and Letterpress")
    );

    expect(result).toEqual({
      message:
        "This series has already been deleted. Go back to the series list.",
      ok: false,
    });
    expect(mockDeleteSeries).not.toHaveBeenCalled();
  });

  it("keeps a refusal and the screen it points to in the dialog", async () => {
    mockDeleteSeries.mockResolvedValueOnce({
      message: "This series cannot be deleted while it has episodes.",
      ok: false,
      reference: "episodes",
    });

    const { deleteSeriesAction } = await import("./actions");

    const result = await deleteSeriesAction(
      null,
      deleteSeriesForm("Sea Breeze and Letterpress")
    );

    expect(result).toEqual({
      message: "This series cannot be deleted while it has episodes.",
      ok: false,
      reference: "episodes",
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("deletes the series and names it to the series list", async () => {
    mockDeleteSeries.mockResolvedValueOnce({ ok: true });

    const { deleteSeriesAction } = await import("./actions");
    await deleteSeriesAction(
      null,
      deleteSeriesForm("Sea Breeze and Letterpress")
    );

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockDeleteSeries).toHaveBeenCalledWith(
      { id: SERIES_ID, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series:SeedSERSAAA1`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:series-wait-free:${SERIES_ID}`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:series-free-after:${SERIES_ID}`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:promotion-codes`
    );
    expect(mockRedirect).toHaveBeenCalledWith("/series?deleted=1");
  });

  it("reads and deletes nothing for an operator the tenant turns away", async () => {
    const loginRedirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminSession.mockRejectedValueOnce(loginRedirect);

    const { deleteSeriesAction } = await import("./actions");

    await expect(
      deleteSeriesAction(null, deleteSeriesForm("Sea Breeze and Letterpress"))
    ).rejects.toBe(loginRedirect);

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockGetSeriesForTenant).not.toHaveBeenCalled();
    expect(mockDeleteSeries).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("uploadSeriesEyeCatchAspectImageAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("replaces one ratio and clears the list and the series' own page", async () => {
    mockUploadSeriesEyeCatchAspectImage.mockResolvedValueOnce({
      ok: true,
      series: { publicId: "SeedSERSAAA1" },
    });

    const { uploadSeriesEyeCatchAspectImageAction } = await import("./actions");

    const result = await uploadSeriesEyeCatchAspectImageAction(
      null,
      eyeCatchFormData({ aspect_image: imageFile(), variant_type: "square" })
    );

    expect(result).toEqual({
      message: "The image for this ratio was replaced.",
      ok: true,
    });
    expect(mockUploadSeriesEyeCatchAspectImage).toHaveBeenCalledWith(
      {
        id: "018f0e6a-2000-7000-8000-000000000001",
        imageContentType: "image/png",
        imageData: new Uint8Array([1, 2, 3]),
        tenantId: TENANT_ID,
        variantType: "square",
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series:SeedSERSAAA1`
    );
  });

  it("refuses a form that does not say which series before calling the API", async () => {
    const { uploadSeriesEyeCatchAspectImageAction } = await import("./actions");

    const result = await uploadSeriesEyeCatchAspectImageAction(
      null,
      eyeCatchFormData({
        aspect_image: imageFile(),
        series_id: "",
        variant_type: "square",
      })
    );

    expect(result).toEqual({
      message: "The series ID to update is missing.",
      ok: false,
    });
    expect(mockUploadSeriesEyeCatchAspectImage).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on the API's refusal and clears nothing", async () => {
    mockUploadSeriesEyeCatchAspectImage.mockResolvedValueOnce({
      message: "Register a cover image first.",
      ok: false,
    });

    const { uploadSeriesEyeCatchAspectImageAction } = await import("./actions");

    const result = await uploadSeriesEyeCatchAspectImageAction(
      null,
      eyeCatchFormData({ aspect_image: imageFile(), variant_type: "square" })
    );

    expect(result).toEqual({
      message: "Register a cover image first.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

/** `formData` with `file` posted as the field `name`. */
const withFile = (formData: FormData, name: string, file: File) => {
  formData.set(name, file);

  return formData;
};

/** Only the reported size matters to the schema, so the bytes stay cheap. */
const oversizedImage = () => {
  const file = imageFile();
  Object.defineProperty(file, "size", { value: 10 * 1024 * 1024 + 1 });

  return file;
};

/** The image is one of the form's several inputs. */
const besideTheImage = (message: string) => ({
  fieldErrors: { eye_catch_image: message },
  message: "Please check the information you entered.",
  ok: false,
});

/** The image is all the form asks for. */
const inTheMessage = (message: string) => ({ message, ok: false });

describe("the series cover upload", () => {
  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("Asia/Seoul");
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const uploads = [
    {
      name: "createSeriesAction",
      api: mockCreateSeries,
      refused: besideTheImage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.createSeriesAction(
          null,
          withFile(basicsFormAt("1"), "eye_catch_image", file)
        ),
    },
    {
      name: "updateSeriesAction",
      api: mockUpdateSeries,
      refused: besideTheImage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.updateSeriesAction(
          null,
          withFile(basicsFormAt("1"), "eye_catch_image", file)
        ),
    },
    {
      name: "updateSeriesEyeCatchAction",
      api: mockSaveSeriesEyeCatchImage,
      refused: inTheMessage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.updateSeriesEyeCatchAction(
          null,
          eyeCatchFormData({ eye_catch_image: file })
        ),
    },
    {
      name: "uploadSeriesEyeCatchAspectImageAction",
      api: mockUploadSeriesEyeCatchAspectImage,
      refused: inTheMessage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.uploadSeriesEyeCatchAspectImageAction(
          null,
          eyeCatchFormData({ aspect_image: file, variant_type: "square" })
        ),
    },
  ];

  it.each(uploads)(
    "$name refuses an image over 10MB without reading it or calling the API",
    async ({ api, refused, run }) => {
      const file = oversizedImage();
      const arrayBuffer = vi.spyOn(file, "arrayBuffer");

      const result = await run(await import("./actions"), file);

      expect(result).toEqual(refused("The image must be 10MB or smaller."));
      expect(arrayBuffer).not.toHaveBeenCalled();
      expect(api).not.toHaveBeenCalled();
    }
  );

  it.each(uploads)(
    "$name refuses a format publira server never reads without calling the API",
    async ({ api, refused, run }) => {
      const file = new File(["<svg></svg>"], "image.svg", {
        type: "image/svg+xml",
      });

      const result = await run(await import("./actions"), file);

      expect(result).toEqual(
        refused("Select a JPEG, PNG, WebP, HEIC, AVIF, or JPEG XL image.")
      );
      expect(api).not.toHaveBeenCalled();
    }
  );

  it.each(uploads)(
    "$name reads the image only once the session is confirmed",
    async (upload) => {
      upload.api.mockResolvedValueOnce({ message: "Refused.", ok: false });
      const file = imageFile();
      const arrayBuffer = vi.spyOn(file, "arrayBuffer");

      await upload.run(await import("./actions"), file);

      expect(arrayBuffer).toHaveBeenCalledOnce();
      expect(arrayBuffer.mock.invocationCallOrder[0]).toBeGreaterThan(
        mockGetAccessToken.mock.invocationCallOrder[0] ?? Infinity
      );
    }
  );
});

const expectNothingSent = () => {
  expect(mockCreateSeries).not.toHaveBeenCalled();
  expect(mockUpdateSeries).not.toHaveBeenCalled();
  expect(mockDeleteSeries).not.toHaveBeenCalled();
  expect(mockDeleteSeriesTranslation).not.toHaveBeenCalled();
  expect(mockUpdateSeriesWaitFreeSettings).not.toHaveBeenCalled();
  expect(mockUpdateSeriesFreeAfterSettings).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  const SERIES_ID = "018f0e6a-2000-7000-8000-000000000001";

  /** A form carrying every field any of the series Actions reads. */
  const seriesForm = (): FormData => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", SERIES_ID);
    formData.set("series_public_id", "SeedSERSAAA1");
    formData.set("id", SERIES_ID);
    formData.set("title", "Sea Breeze and Letterpress");
    formData.set("title_confirmation", "Sea Breeze and Letterpress");
    formData.set("synopsis", "A print shop by the sea.");
    formData.set("reading_period_hours", "24");
    formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
    formData.set("status", "ongoing");
    formData.set("age_rating", "all");
    formData.set("availability", "all");
    formData.set("comment_mode", "");
    formData.set("purchase_availability", "");
    formData.set("reading_direction", "rtl");
    formData.set("spread_start_page", "2");
    formData.set("clear_eye_catch_image", "1");
    formData.set("translation_locale", "en");
    formData.set("variant_type", "square");
    formData.set("aspect_image", imageFile());
    formData.set("enabled", "on");
    formData.set("recharge_hours", "23");
    formData.set("access_hours", "72");
    formData.set("days_after_publication", "30");
    formData.set("excluded_latest_count", "1");

    return formData;
  };

  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("Asia/Seoul");
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const writes = [
    "createSeriesAction",
    "updateSeriesAction",
    "updateSeriesEyeCatchAction",
    "deleteSeriesTranslationAction",
    "deleteSeriesAction",
    "uploadSeriesEyeCatchAspectImageAction",
    "updateSeriesWaitFreeSettingsAction",
    "updateSeriesFreeAfterSettingsAction",
  ] as const;

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (name) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );
      const actions = await import("./actions");

      await expect(actions[name](null, seriesForm())).rejects.toThrow(
        "cross-origin request"
      );

      expectNothingSent();
      expect(mockGetSeriesForTenant).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (name) => {
      await endSessionOnce(mockGetAccessToken, mockRedirect);
      const actions = await import("./actions");

      await expectSignInRedirect(actions[name](null, seriesForm()));

      expectNothingSent();
    }
  );
});
