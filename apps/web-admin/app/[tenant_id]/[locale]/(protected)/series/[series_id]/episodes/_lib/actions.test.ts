import type * as NextHeadersModule from "next/headers";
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

const {
  mockAssertSameOrigin,
  mockBulkEditEpisodeCredits,
  mockCreateEpisode,
  mockCreateSeriesCampaignPrices,
  mockCreateSeriesFreeWindows,
  mockGetAccessToken,
  mockCookies,
  mockGetTenantDisplayLocale,
  mockReadTenantTimeZone,
  mockListAllCreators,
  mockListAllEpisodes,
  mockListCreatorRoles,
  mockRedirect,
  mockReorderEpisodePage,
  mockUpdateTag,
  mockVerifyAdminSession,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockBulkEditEpisodeCredits: vi.fn(),
  mockCreateEpisode: vi.fn(),
  mockCreateSeriesCampaignPrices: vi.fn(),
  mockCreateSeriesFreeWindows: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockCookies: vi.fn(),
  mockGetTenantDisplayLocale: vi.fn(),
  mockReadTenantTimeZone: vi.fn(),
  mockListAllCreators: vi.fn(),
  mockListAllEpisodes: vi.fn(),
  mockListCreatorRoles: vi.fn(),
  mockRedirect: vi.fn(),
  mockReorderEpisodePage: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
}));

vi.mock("next/headers", async (importOriginal) => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return {
    ...(await importOriginal<typeof NextHeadersModule>()),
    cookies: mockCookies,
    headers: requestWithoutSession.headers,
  };
});

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/public-api", () => ({
  getTenantCurrency: () => Promise.resolve("JPY"),
  getTenantDisplayLocale: mockGetTenantDisplayLocale,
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

vi.mock("#lib/creator", () => ({
  listAllCreatorsForTenant: mockListAllCreators,
}));

vi.mock("#lib/creator-roles", () => ({
  listCreatorRolesForTenant: mockListCreatorRoles,
}));

vi.mock("#lib/episode", () => ({
  bulkEditEpisodeCredits: mockBulkEditEpisodeCredits,
  createEpisode: mockCreateEpisode,
  episodesCacheTag: (tenantId: string) => `tenant:${tenantId}:episodes`,
  listAllEpisodesForTenant: mockListAllEpisodes,
  reorderEpisodePage: mockReorderEpisodePage,
}));

vi.mock("#lib/episode-campaign-price", () => ({
  createSeriesCampaignPrices: mockCreateSeriesCampaignPrices,
  episodeCampaignPricesCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:episode-campaign-prices`,
}));

vi.mock("#lib/episode-free-window", () => ({
  createSeriesFreeWindows: mockCreateSeriesFreeWindows,
  episodeFreeWindowsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:episode-free-windows`,
}));

vi.mock("#lib/tenant-timezone", () => ({
  readTenantTimeZone: mockReadTenantTimeZone,
}));

const createEpisodeFormData = (): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
  formData.set("series_public_id", "SeedSERSAAA1");
  formData.set("title", "Episode title");
  formData.set("price", "0");
  formData.set("price_currency", "JPY");
  formData.set("reading_period_hours", "24");
  formData.set("availability", "");
  formData.set("purchase_availability", "");

  return formData;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

// Only the clock is faked, so what waits on a real timer still runs.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
  vi.setSystemTime(Temporal.Instant.from(NOW).epochMilliseconds);
});

afterEach(() => {
  vi.useRealTimers();
});

const TENANT_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

/** The moment every test in this file runs at. */
const NOW = "2026-03-01T00:00:00Z";

const setLocaleCookie = (value?: string) => {
  mockCookies.mockResolvedValue({
    get: (name: string) =>
      name === "publira_locale" && value !== undefined
        ? { name, value }
        : undefined,
  });
};

// The option-list Actions resolve the operator's language from the cookie;
// most tests here are about something else and read in English.
beforeEach(() => {
  setLocaleCookie("en");
});

describe("episode create actions", () => {
  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("UTC");
    // `withAdminSessionReauth` resolves the session before the mutation runs;
    // without a token every Action under test would redirect to /login.
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("creating an episode clears the dashboard tag so the new draft is counted at once", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      episode: { publicId: "SeedEPSDAAA1" },
      ok: true,
    });

    const { createEpisodeAction } = await import("./actions");

    await createEpisodeAction(null, createEpisodeFormData());

    // The dashboard counts drafts and lists them in its publishing queue, so a
    // new episode changes what it shows.
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:dashboard`);
    // The series' episode list now holds one more row.
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?created=1"
    );
  });

  it("goes on to a fresh form in the same series when asked for another", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      episode: { publicId: "SeedEPSDAAA1" },
      ok: true,
    });

    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("after_create", "another");

    await createEpisodeAction(null, formData);

    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1/episodes/new?created=1"
    );
  });

  it.each([
    ["its own screen", undefined, "/SeedEPSDAAA1"],
    ["the next form", "another", "/new"],
  ])(
    "says on %s that the time submitted the episode for review",
    async (_, afterCreate, path) => {
      mockCreateEpisode.mockResolvedValueOnce({
        episode: { publicId: "SeedEPSDAAA1", reviewState: "in_review" },
        ok: true,
      });

      const { createEpisodeAction } = await import("./actions");
      const formData = createEpisodeFormData();
      formData.set("publish_at", "2099-06-01T10:00:00Z");

      if (afterCreate) {
        formData.set("after_create", afterCreate);
      }

      await createEpisodeAction(null, formData);

      expect(mockRedirect).toHaveBeenCalledExactlyOnceWith(
        `/series/SeedSERSAAA1/episodes${path}?created_in_review=1`
      );
    }
  );

  it("stays on the form when the episode asked for another is not saved", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      message: "Could not create the episode. Please try again later.",
      ok: false,
    });

    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("after_create", "another");

    const result = await createEpisodeAction(null, formData);

    expect(result).toEqual({
      message: "Could not create the episode. Please try again later.",
      ok: false,
    });
    expect(mockCreateEpisode).toHaveBeenCalledTimes(1);
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a series public ID that would lead to another screen", async () => {
    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("series_public_id", "../settings");

    await expect(createEpisodeAction(null, formData)).resolves.toMatchObject({
      message: "Series ID is missing.",
      ok: false,
    });
    expect(mockCreateEpisode).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  // The form was opened while the tenant sold in another currency, so the
  // number in it is an amount of that currency.
  it("refuses a price typed in the currency the tenant sold in before", async () => {
    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("price", "5.00");
    formData.set("price_currency", "USD");

    const result = await createEpisodeAction(null, formData);

    expect(result).toMatchObject({
      message:
        "The tenant's currency changed after this form was opened. Reload the page and enter the price again.",
      ok: false,
    });
    expect(mockCreateEpisode).not.toHaveBeenCalled();
  });

  // The rental period starts at the series' on a new episode, so it is the
  // rental price that rents it.
  it("creates an episode that is not rented while the rental price is blank", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      episode: { publicId: "SeedEPSDAAA1" },
      ok: true,
    });

    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("rental_price", "");
    formData.set("rental_period_hours", "48");

    await createEpisodeAction(null, formData);

    expect(mockCreateEpisode).toHaveBeenCalledWith(
      expect.objectContaining({ rentalPeriodHours: 0, rentalPrice: 0 }),
      "en"
    );
  });

  it("creates an episode rented below its price", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      episode: { publicId: "SeedEPSDAAA1" },
      ok: true,
    });

    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("price", "120");
    formData.set("rental_price", "80");
    formData.set("rental_period_hours", "48");

    await createEpisodeAction(null, formData);

    expect(mockCreateEpisode).toHaveBeenCalledWith(
      expect.objectContaining({
        price: 120,
        rentalPeriodHours: 48,
        rentalPrice: 80,
      }),
      "en"
    );
  });

  it("creates a priced episode with the pages it opens before a purchase", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      episode: { publicId: "SeedEPSDAAA1" },
      ok: true,
    });

    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("price", "120");
    formData.set("preview_page_count", "3");

    await createEpisodeAction(null, formData);

    expect(mockCreateEpisode).toHaveBeenCalledWith(
      expect.objectContaining({ previewPageCount: 3, price: 120 }),
      "en"
    );
  });

  it("creates a free episode with no preview, whatever the form posted", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      episode: { publicId: "SeedEPSDAAA1" },
      ok: true,
    });

    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("price", "0");
    formData.set("preview_page_count", "3");

    await createEpisodeAction(null, formData);

    expect(mockCreateEpisode).toHaveBeenCalledWith(
      expect.objectContaining({ previewPageCount: 0, price: 0 }),
      "en"
    );
  });

  it("refuses a negative preview page count in words that name the field", async () => {
    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("price", "120");
    formData.set("preview_page_count", "-1");

    const result = await createEpisodeAction(null, formData);

    expect(result).toEqual({
      fieldErrors: {
        preview_page_count: "Preview pages must be a whole number, 0 or more.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateEpisode).not.toHaveBeenCalled();
  });

  it("refuses a rental that does not undercut the price", async () => {
    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("price", "120");
    formData.set("rental_price", "150");
    formData.set("rental_period_hours", "48");

    const result = await createEpisodeAction(null, formData);

    expect(result).toEqual({
      fieldErrors: {
        rental_price:
          "Rental price must be lower than the price. A free episode cannot be rented.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateEpisode).not.toHaveBeenCalled();
  });

  it("sends the empty availability as following the series", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      episode: { publicId: "SeedEPSDAAA1" },
      ok: true,
    });

    const { createEpisodeAction } = await import("./actions");

    await createEpisodeAction(null, createEpisodeFormData());

    expect(mockCreateEpisode).toHaveBeenCalledWith(
      expect.objectContaining({ availability: "" }),
      "en"
    );
  });

  it("sends the surfaces an episode is created for", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      episode: { publicId: "SeedEPSDAAA1" },
      ok: true,
    });

    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("availability", "web");

    await createEpisodeAction(null, formData);

    expect(mockCreateEpisode).toHaveBeenCalledWith(
      expect.objectContaining({ availability: "web" }),
      "en"
    );
  });

  it("refuses surfaces the form could not have offered", async () => {
    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("availability", "everywhere");

    const result = await createEpisodeAction(null, formData);

    expect(result).toEqual({
      fieldErrors: {
        availability:
          "Choose where the episode is shown, or follow the series.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateEpisode).not.toHaveBeenCalled();
  });

  it("sends where an episode is created to be sold", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      episode: { publicId: "SeedEPSDAAA1" },
      ok: true,
    });

    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("purchase_availability", "app");

    await createEpisodeAction(null, formData);

    expect(mockCreateEpisode).toHaveBeenCalledWith(
      expect.objectContaining({ purchaseAvailability: "app" }),
      "en"
    );
  });

  it("refuses a place of sale the form could not have offered", async () => {
    const { createEpisodeAction } = await import("./actions");
    const formData = createEpisodeFormData();
    formData.set("purchase_availability", "everywhere");

    const result = await createEpisodeAction(null, formData);

    expect(result).toEqual({
      fieldErrors: {
        purchase_availability:
          "Choose where the episode is sold, or follow the series.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateEpisode).not.toHaveBeenCalled();
  });

  it("sends a publication time that has already passed, which the server keeps until the episode has pages", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      episode: { publicId: "SeedEPSDAAA1" },
      ok: true,
    });
    const formData = createEpisodeFormData();
    formData.set("publish_at", "2000-01-01T00:00:00Z");

    const { createEpisodeAction } = await import("./actions");

    await createEpisodeAction(null, formData);

    expect(mockCreateEpisode).toHaveBeenCalledWith(
      expect.objectContaining({ publishAt: "2000-01-01T00:00:00Z" }),
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/series/SeedSERSAAA1/episodes/SeedEPSDAAA1?created=1"
    );
  });

  it("reads the publication time's wall clock in the tenant time zone", async () => {
    mockReadTenantTimeZone.mockResolvedValue("America/Los_Angeles");
    mockCreateEpisode.mockResolvedValueOnce({
      episode: { publicId: "SeedEPSDAAA1" },
      ok: true,
    });
    const formData = createEpisodeFormData();
    // Zone-less wall clock, as posted by <input type="datetime-local">.
    formData.set("publish_at", "2026-06-01T10:00");

    const { createEpisodeAction } = await import("./actions");

    await createEpisodeAction(null, formData);

    // PDT (UTC-7) in June — 10:00 in Los Angeles is 17:00Z.
    expect(mockCreateEpisode).toHaveBeenCalledWith(
      expect.objectContaining({ publishAt: "2026-06-01T17:00:00Z" }),
      "en"
    );
    expect(mockReadTenantTimeZone).toHaveBeenCalledWith(TENANT_ID);
  });

  it("refuses a publication time that does not parse", async () => {
    const formData = createEpisodeFormData();
    formData.set("publish_at", "not a time");

    const { createEpisodeAction } = await import("./actions");

    const result = await createEpisodeAction(null, formData);

    expect(result).toEqual({
      fieldErrors: { publish_at: "The publication date and time is invalid." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateEpisode).not.toHaveBeenCalled();
  });

  it("leaves the cache alone when the episode cannot be created", async () => {
    mockCreateEpisode.mockResolvedValueOnce({
      message: "Could not create the episode.",
      ok: false,
    });

    const { createEpisodeAction } = await import("./actions");

    const result = await createEpisodeAction(null, createEpisodeFormData());

    expect(result).toEqual({
      message: "Could not create the episode.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const fortyEpisodes = Array.from({ length: 40 }, (_, index) => ({
  id: `018f0e6a-4000-7000-8000-0000000000${String(index + 1).padStart(2, "0")}`,
  publicId: `EP${String(index + 1).padStart(2, "0")}`,
  status: index === 0 ? "published" : "scheduled",
  title: `Episode ${index + 1}`,
}));

/** One episode more than a bulk action on the series may cover. */
const manyEpisodes = Array.from({ length: 1001 }, (_, index) => ({
  id: `018f0e6a-4000-7000-8000-${String(index + 1).padStart(12, "0")}`,
  publicId: `EP${String(index + 1)}`,
  status: "scheduled",
  title: `Episode ${index + 1}`,
}));

/** The `episode_ids` field posted with the first `count` of `manyEpisodes` checked. */
const manyEpisodeIds = (count: number): string =>
  JSON.stringify(manyEpisodes.slice(0, count).map((episode) => episode.id));

const bulkCreditFormData = (): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
  formData.set("operation", "replace");
  formData.set(
    "episode_ids",
    JSON.stringify(fortyEpisodes.slice(0, 11).map((episode) => episode.id))
  );
  formData.set("from_creator_id", "018f0e6a-7000-7000-8000-00000000000b");
  formData.set("from_role_id", "018f0e6a-8000-7000-8000-00000000000a");
  formData.set("to_creator_id", "018f0e6a-7000-7000-8000-00000000000c");
  formData.set("to_role_id", "018f0e6a-8000-7000-8000-00000000000a");

  return formData;
};

/** `bulkCreditFormData` with `fields` posted in place of its own. */
const creditOperationFormData = (fields: Record<string, string>): FormData => {
  const formData = bulkCreditFormData();

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

const setShareFormData = (share: string): FormData => {
  const formData = bulkCreditFormData();
  formData.set("operation", "set_share");
  formData.set("creator_id", "018f0e6a-7000-7000-8000-00000000000b");
  formData.set("role_id", "018f0e6a-8000-7000-8000-00000000000a");
  formData.set("share", share);

  return formData;
};

describe("bulkEditEpisodeCreditsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockListAllEpisodes.mockResolvedValue({
      episodes: fortyEpisodes,
      ok: true,
    });
  });

  it("resolves the checked episodes of a 40-episode series and sends only those public ids", async () => {
    mockBulkEditEpisodeCredits.mockResolvedValueOnce({
      changedEpisodeIds: fortyEpisodes
        .slice(0, 11)
        .map((episode) => episode.id),
      ok: true,
      unchangedEpisodes: [],
    });

    const { bulkEditEpisodeCreditsAction } = await import("./actions");

    const result = await bulkEditEpisodeCreditsAction(
      null,
      bulkCreditFormData()
    );

    expect(mockBulkEditEpisodeCredits).toHaveBeenCalledWith(
      {
        episodeIds: fortyEpisodes.slice(0, 11).map((episode) => episode.id),
        operation: {
          from: {
            creatorId: "018f0e6a-7000-7000-8000-00000000000b",
            roleId: "018f0e6a-8000-7000-8000-00000000000a",
          },
          to: {
            creatorId: "018f0e6a-7000-7000-8000-00000000000c",
            roleId: "018f0e6a-8000-7000-8000-00000000000a",
          },
          type: "replace",
        },
        seriesId: "018f0e6a-2000-7000-8000-000000000001",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
    expect(result).toMatchObject({
      ok: true,
    });

    if (!result?.ok) {
      return;
    }

    expect(result.changedEpisodeIds).toHaveLength(11);
    expect(result.changedEpisodeIds.at(-1)).toBe(
      "018f0e6a-4000-7000-8000-000000000011"
    );
    expect(
      result.changedEpisodeIds.includes("018f0e6a-4000-7000-8000-000000000012")
    ).toBe(false);
  });

  it("sends a sparse selection in reading order", async () => {
    mockBulkEditEpisodeCredits.mockResolvedValueOnce({
      changedEpisodeIds: [
        "018f0e6a-4000-7000-8000-000000000001",
        "018f0e6a-4000-7000-8000-000000000007",
        "018f0e6a-4000-7000-8000-000000000011",
      ],
      ok: true,
      unchangedEpisodes: [],
    });

    const formData = bulkCreditFormData();
    formData.set(
      "episode_ids",
      JSON.stringify([
        "018f0e6a-4000-7000-8000-000000000011",
        "018f0e6a-4000-7000-8000-000000000001",
        "018f0e6a-4000-7000-8000-000000000007",
      ])
    );

    const { bulkEditEpisodeCreditsAction } = await import("./actions");
    const result = await bulkEditEpisodeCreditsAction(null, formData);

    expect(mockBulkEditEpisodeCredits).toHaveBeenCalledWith(
      expect.objectContaining({
        episodeIds: [
          "018f0e6a-4000-7000-8000-000000000001",
          "018f0e6a-4000-7000-8000-000000000007",
          "018f0e6a-4000-7000-8000-000000000011",
        ],
      }),
      "en"
    );
    expect(result).toMatchObject({ ok: true });
  });

  describe("when approved episodes are among those changed", () => {
    const [changed, skipped, draft] = fortyEpisodes;

    const approved = { reviewState: "approved", status: "scheduled" };
    const inReview = { reviewState: "in_review", status: "scheduled" };

    beforeEach(() => {
      mockListAllEpisodes.mockResolvedValueOnce({
        episodes: [
          { ...changed, ...approved },
          { ...skipped, ...approved },
          { ...draft, reviewState: "", status: "draft" },
          ...fortyEpisodes.slice(3),
        ],
        ok: true,
      });
      mockBulkEditEpisodeCredits.mockResolvedValueOnce({
        changedEpisodeIds: [changed?.id, draft?.id],
        ok: true,
        unchangedEpisodes: [],
      });
    });

    it("counts those the change put back in review", async () => {
      mockListAllEpisodes.mockResolvedValueOnce({
        episodes: [
          { ...changed, ...inReview },
          { ...skipped, ...inReview },
        ],
        ok: true,
      });

      const { bulkEditEpisodeCreditsAction } = await import("./actions");

      await expect(
        bulkEditEpisodeCreditsAction(null, bulkCreditFormData())
      ).resolves.toMatchObject({ ok: true, reopenedEpisodeCount: 1 });
    });

    it("counts none when the episodes cannot be read again", async () => {
      mockListAllEpisodes.mockResolvedValueOnce({
        message: "Unavailable",
        ok: false,
      });

      const { bulkEditEpisodeCreditsAction } = await import("./actions");

      await expect(
        bulkEditEpisodeCreditsAction(null, bulkCreditFormData())
      ).resolves.toMatchObject({ ok: true, reopenedEpisodeCount: 0 });
    });

    it("keeps the saved edit's answer when reading them again throws", async () => {
      const warn = vi.spyOn(console, "warn").mockReturnValue();
      const error = new Error("The episodes could not be read.");
      mockListAllEpisodes.mockRejectedValueOnce(error);

      const { bulkEditEpisodeCreditsAction } = await import("./actions");

      await expect(
        bulkEditEpisodeCreditsAction(null, bulkCreditFormData())
      ).resolves.toMatchObject({
        changedEpisodeIds: [changed?.id, draft?.id],
        ok: true,
        reopenedEpisodeCount: 0,
      });
      expect(warn).toHaveBeenCalledWith(
        "[web-admin] countReopenedEpisodes failed",
        error
      );
      warn.mockRestore();
    });
  });

  it("refuses the selection when a checked episode has left the series", async () => {
    const formData = bulkCreditFormData();
    formData.set(
      "episode_ids",
      JSON.stringify([
        "018f0e6a-4000-7000-8000-000000000001",
        "018f0e6a-4000-7000-8000-0000000000ff",
      ])
    );

    const { bulkEditEpisodeCreditsAction } = await import("./actions");
    const result = await bulkEditEpisodeCreditsAction(null, formData);

    expect(result).toEqual({
      message:
        "One of the chosen episodes is no longer in this series. Reload the page and try again.",
      ok: false,
    });
    expect(mockBulkEditEpisodeCredits).not.toHaveBeenCalled();
  });

  it("asks for a check when no episode is checked", async () => {
    const formData = bulkCreditFormData();
    formData.set("episode_ids", "[]");

    const { bulkEditEpisodeCreditsAction } = await import("./actions");
    const result = await bulkEditEpisodeCreditsAction(null, formData);

    expect(result).toEqual({
      message: "Choose at least one episode.",
      ok: false,
    });
    expect(mockBulkEditEpisodeCredits).not.toHaveBeenCalled();
  });

  it("sends a set-share with the typed percentage in basis points", async () => {
    mockBulkEditEpisodeCredits.mockResolvedValueOnce({
      changedEpisodeIds: ["EP01"],
      ok: true,
      unchangedEpisodes: [],
    });

    const { bulkEditEpisodeCreditsAction } = await import("./actions");
    await bulkEditEpisodeCreditsAction(null, setShareFormData("33.33"));

    expect(mockBulkEditEpisodeCredits).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: {
          credit: {
            creatorId: "018f0e6a-7000-7000-8000-00000000000b",
            roleId: "018f0e6a-8000-7000-8000-00000000000a",
          },
          shareBps: 3333,
          type: "set_share",
        },
      }),
      "en"
    );
  });

  it.each(["add", "remove"])(
    "sends %s with the credit it names",
    async (operation) => {
      mockBulkEditEpisodeCredits.mockResolvedValueOnce({
        changedEpisodeIds: [],
        ok: true,
        unchangedEpisodes: [],
      });

      const { bulkEditEpisodeCreditsAction } = await import("./actions");

      await bulkEditEpisodeCreditsAction(
        null,
        creditOperationFormData({
          operation,
          creator_id: "018f0e6a-7000-7000-8000-00000000000b",
          role_id: "018f0e6a-8000-7000-8000-00000000000a",
        })
      );

      expect(mockBulkEditEpisodeCredits).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: {
            credit: {
              creatorId: "018f0e6a-7000-7000-8000-00000000000b",
              roleId: "018f0e6a-8000-7000-8000-00000000000a",
            },
            type: operation,
          },
        }),
        "en"
      );
    }
  );

  // The form posts every field whatever the operation, blank until chosen.
  it.each([
    ["add", "creator_id"],
    ["add", "role_id"],
    ["remove", "creator_id"],
    ["remove", "role_id"],
    ["set_share", "creator_id"],
    ["set_share", "role_id"],
    ["replace", "from_creator_id"],
    ["replace", "from_role_id"],
    ["replace", "to_creator_id"],
    ["replace", "to_role_id"],
  ])("refuses %s while %s is blank", async (operation, blank) => {
    const { bulkEditEpisodeCreditsAction } = await import("./actions");

    const result = await bulkEditEpisodeCreditsAction(
      null,
      creditOperationFormData({
        operation,
        creator_id: "018f0e6a-7000-7000-8000-00000000000b",
        role_id: "018f0e6a-8000-7000-8000-00000000000a",
        share: "25",
        [blank]: "",
      })
    );

    expect(result).toEqual({
      fieldErrors: { [blank]: "Choose an author and a role." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockBulkEditEpisodeCredits).not.toHaveBeenCalled();
  });

  it("refuses to replace a credit with itself", async () => {
    const { bulkEditEpisodeCreditsAction } = await import("./actions");

    const result = await bulkEditEpisodeCreditsAction(
      null,
      creditOperationFormData({
        to_creator_id: "018f0e6a-7000-7000-8000-00000000000b",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        to_creator_id:
          "The replacement has to name a different author or role.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockBulkEditEpisodeCredits).not.toHaveBeenCalled();
  });

  it.each(["", "rename"])(
    "refuses an operation posted as %j",
    async (operation) => {
      const { bulkEditEpisodeCreditsAction } = await import("./actions");

      const result = await bulkEditEpisodeCreditsAction(
        null,
        creditOperationFormData({ operation })
      );

      expect(result).toEqual({
        fieldErrors: { operation: "Choose an operation." },
        message: "Choose an operation.",
        ok: false,
      });
      expect(mockBulkEditEpisodeCredits).not.toHaveBeenCalled();
    }
  );

  it.each(["", "120", "12.345"])(
    "refuses a set-share whose share box holds %j",
    async (share) => {
      const { bulkEditEpisodeCreditsAction } = await import("./actions");

      const result = await bulkEditEpisodeCreditsAction(
        null,
        setShareFormData(share)
      );

      expect(result).toEqual({
        fieldErrors: {
          share:
            "Enter each share as a percentage from 0 to 100, with up to two decimal places.",
        },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockBulkEditEpisodeCredits).not.toHaveBeenCalled();
    }
  );

  it("sends nothing when the series' episodes cannot be read", async () => {
    mockListAllEpisodes.mockResolvedValueOnce({
      message: "The episodes could not be read.",
      ok: false,
    });

    const { bulkEditEpisodeCreditsAction } = await import("./actions");

    const result = await bulkEditEpisodeCreditsAction(
      null,
      bulkCreditFormData()
    );

    expect(result).toEqual({
      message: "The episodes could not be read.",
      ok: false,
    });
    expect(mockBulkEditEpisodeCredits).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  describe("at the most episodes one edit may cover", () => {
    beforeEach(() => {
      mockListAllEpisodes.mockResolvedValue({
        episodes: manyEpisodes,
        ok: true,
      });
    });

    it("sends a selection of 1000 episodes", async () => {
      mockBulkEditEpisodeCredits.mockResolvedValueOnce({
        changedEpisodeIds: [],
        ok: true,
        unchangedEpisodes: [],
      });

      const { bulkEditEpisodeCreditsAction } = await import("./actions");

      const result = await bulkEditEpisodeCreditsAction(
        null,
        creditOperationFormData({ episode_ids: manyEpisodeIds(1000) })
      );

      expect(result).toMatchObject({ ok: true });
      expect(mockBulkEditEpisodeCredits).toHaveBeenCalledOnce();
    });

    it("refuses a selection of 1001 episodes", async () => {
      const { bulkEditEpisodeCreditsAction } = await import("./actions");

      const result = await bulkEditEpisodeCreditsAction(
        null,
        creditOperationFormData({ episode_ids: manyEpisodeIds(1001) })
      );

      expect(result).toEqual({
        message: "A selection can cover at most 1,000 episodes.",
        ok: false,
      });
      expect(mockBulkEditEpisodeCredits).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    });
  });

  it("returns the API's refusal and leaves the episode list cached", async () => {
    mockBulkEditEpisodeCredits.mockResolvedValueOnce({
      message: "The credits were refused.",
      ok: false,
    });

    const { bulkEditEpisodeCreditsAction } = await import("./actions");

    const result = await bulkEditEpisodeCreditsAction(
      null,
      bulkCreditFormData()
    );

    expect(result).toEqual({
      message: "The credits were refused.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const reorderFormData = (): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
  formData.set(
    "current_episode_ids",
    JSON.stringify([fortyEpisodes[0]?.id, fortyEpisodes[1]?.id])
  );
  formData.set(
    "ordered_episode_ids",
    JSON.stringify([fortyEpisodes[1]?.id, fortyEpisodes[0]?.id])
  );

  return formData;
};

describe("reorderEpisodesAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("clears the episode tag once the new order is saved", async () => {
    mockReorderEpisodePage.mockResolvedValueOnce({ episodes: [], ok: true });

    const { reorderEpisodesAction } = await import("./actions");
    const result = await reorderEpisodesAction(reorderFormData());

    expect(result).toEqual({ ok: true });
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
  });

  it("clears the episode tag when the episodes changed meanwhile, so the answer carries their order", async () => {
    mockReorderEpisodePage.mockResolvedValueOnce({
      conflict: true,
      message: "The episodes changed.",
      ok: false,
    });

    const { reorderEpisodesAction } = await import("./actions");
    const result = await reorderEpisodesAction(reorderFormData());

    expect(result).toEqual({ message: "The episodes changed.", ok: false });
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
  });

  it("leaves the cache alone when the order cannot be saved for another reason", async () => {
    mockReorderEpisodePage.mockResolvedValueOnce({
      conflict: false,
      message: "The order could not be saved.",
      ok: false,
    });

    const { reorderEpisodesAction } = await import("./actions");
    await reorderEpisodesAction(reorderFormData());

    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("listEpisodeCreditRangeOptionsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockListAllEpisodes.mockResolvedValue({
      episodes: fortyEpisodes.slice(0, 2),
      nextToken: "",
      ok: true,
      previousToken: "",
    });
    mockListAllCreators.mockResolvedValue({
      creators: [{ id: "SeedCRTRAAA1", name: "Example Author" }],
      nextToken: "",
      ok: true,
      previousToken: "",
    });
    mockListCreatorRoles.mockResolvedValue({ creatorRoles: [], ok: true });
  });

  it("answers the episodes, creators, and roles of the tenant it names", async () => {
    const { listEpisodeCreditRangeOptionsAction } = await import("./actions");

    const result = await listEpisodeCreditRangeOptionsAction(
      TENANT_ID,
      "018f0e6a-2000-7000-8000-000000000001"
    );

    expect(result.creators).toEqual([
      { id: "SeedCRTRAAA1", name: "Example Author" },
    ]);
    expect(result.episodes).toEqual([
      {
        id: fortyEpisodes[0]?.id,
        published: true,
        publicId: "EP01",
        title: "Episode 1",
      },
      {
        id: fortyEpisodes[1]?.id,
        published: false,
        publicId: "EP02",
        title: "Episode 2",
      },
    ]);
    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockListAllEpisodes).toHaveBeenCalledWith(
      {
        seriesId: "018f0e6a-2000-7000-8000-000000000001",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockListAllCreators).toHaveBeenCalledWith(TENANT_ID, "en");
    expect(mockListCreatorRoles).toHaveBeenCalledWith(TENANT_ID, "en");
  });

  // An Action's arguments come from the client, so the language it reads in
  // is resolved on the server, as every console screen resolves it.
  it("reads the lists in the language of the operator's locale cookie", async () => {
    setLocaleCookie("ja");
    const { listEpisodeCreditRangeOptionsAction } = await import("./actions");

    await listEpisodeCreditRangeOptionsAction(
      TENANT_ID,
      "018f0e6a-2000-7000-8000-000000000001"
    );

    expect(mockGetTenantDisplayLocale).not.toHaveBeenCalled();
    expect(mockListAllEpisodes).toHaveBeenCalledWith(
      {
        seriesId: "018f0e6a-2000-7000-8000-000000000001",
        tenantId: TENANT_ID,
      },
      "ja"
    );
    expect(mockListAllCreators).toHaveBeenCalledWith(TENANT_ID, "ja");
    expect(mockListCreatorRoles).toHaveBeenCalledWith(TENANT_ID, "ja");
  });

  it("reads the lists in the tenant's default language when there is no cookie", async () => {
    setLocaleCookie();
    mockGetTenantDisplayLocale.mockResolvedValueOnce("ko");
    const { listEpisodeCreditRangeOptionsAction } = await import("./actions");

    await listEpisodeCreditRangeOptionsAction(
      TENANT_ID,
      "018f0e6a-2000-7000-8000-000000000001"
    );

    expect(mockGetTenantDisplayLocale).toHaveBeenCalledWith(TENANT_ID);
    expect(mockListAllCreators).toHaveBeenCalledWith(TENANT_ID, "ko");
    expect(mockListCreatorRoles).toHaveBeenCalledWith(TENANT_ID, "ko");
  });

  describe("when one of the lists cannot be read", () => {
    const creators = [{ id: "SeedCRTRAAA1", name: "Example Author" }];
    const creatorRoles = [{ id: "SeedROLEAAA1", name: "Artist" }];

    const episodes = [
      {
        id: fortyEpisodes[0]?.id,
        published: true,
        publicId: "EP01",
        title: "Episode 1",
      },
      {
        id: fortyEpisodes[1]?.id,
        published: false,
        publicId: "EP02",
        title: "Episode 2",
      },
    ];

    beforeEach(() => {
      mockListCreatorRoles.mockResolvedValue({ creatorRoles, ok: true });
    });

    it.each([
      {
        answer: { creators: [], message: "Not read.", ok: false },
        expected: {
          creatorRoles,
          episodes,
          creators: [],
          creatorsErrorMessage: "Not read.",
        },
        list: "authors",
        read: mockListAllCreators,
      },
      {
        answer: { creatorRoles: [], message: "Not read.", ok: false },
        expected: {
          creators,
          episodes,
          creatorRoles: [],
          creatorRolesErrorMessage: "Not read.",
        },
        list: "author roles",
        read: mockListCreatorRoles,
      },
      {
        answer: { message: "Not read.", ok: false },
        expected: {
          creatorRoles,
          creators,
          episodes: [],
          episodesErrorMessage: "Not read.",
        },
        list: "episodes",
        read: mockListAllEpisodes,
      },
    ])(
      "reports the $list as unread beside the lists it did read",
      async ({ answer, expected, read }) => {
        read.mockResolvedValue(answer);

        const { listEpisodeCreditRangeOptionsAction } =
          await import("./actions");

        const result = await listEpisodeCreditRangeOptionsAction(
          TENANT_ID,
          "018f0e6a-2000-7000-8000-000000000001"
        );

        expect(result).toEqual(expected);
      }
    );
  });

  it.each(["", "SeedSERSAAA1"])(
    "reads nothing for a series named as %j",
    async (seriesId) => {
      const { listEpisodeCreditRangeOptionsAction } = await import("./actions");

      const result = await listEpisodeCreditRangeOptionsAction(
        TENANT_ID,
        seriesId
      );

      expect(result).toEqual({
        creatorRoles: [],
        creators: [],
        episodes: [],
        episodesErrorMessage: "Series ID is missing.",
      });
      expect(mockListAllEpisodes).not.toHaveBeenCalled();
      expect(mockListAllCreators).not.toHaveBeenCalled();
      expect(mockListCreatorRoles).not.toHaveBeenCalled();
    }
  );
});

const campaignEpisodeId = (n: number) =>
  `018f0e6a-4000-7000-8000-00000000000${String(n)}`;

describe("createSeriesFreeWindowsAction", () => {
  const SERIES_ID = "018f0e6a-2000-7000-8000-000000000001";
  const startsAt = "2026-03-01T01:00:00Z";
  const endsAt = "2026-03-02T01:00:00Z";

  const bulkFormData = (fields: Record<string, string>): FormData => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", SERIES_ID);
    formData.set("starts_at", startsAt);
    formData.set("ends_at", endsAt);
    formData.set("episode_ids", "[]");
    formData.set("first_count", "1");

    for (const [name, value] of Object.entries(fields)) {
      formData.set(name, value);
    }

    return formData;
  };

  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("UTC");
    mockGetAccessToken.mockResolvedValue("session-token");
    mockListAllEpisodes.mockResolvedValue({
      episodes: [1, 2, 3].map((n) => ({ id: campaignEpisodeId(n) })),
      ok: true,
    });
    mockCreateSeriesFreeWindows.mockImplementation(
      (input: { episodeIds?: string[] }) =>
        Promise.resolve({
          freeWindows: (input.episodeIds ?? [1, 2, 3]).map(() => ({})),
          ok: true,
        })
    );
  });

  it("schedules the checked episodes in reading order and clears the windows' tag", async () => {
    const { createSeriesFreeWindowsAction } = await import("./actions");

    const result = await createSeriesFreeWindowsAction(
      null,
      bulkFormData({
        episode_ids: JSON.stringify([
          campaignEpisodeId(3),
          campaignEpisodeId(1),
        ]),
        target: "selected",
      })
    );

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockCreateSeriesFreeWindows).toHaveBeenCalledWith(
      {
        endsAt,
        startsAt,
        episodeIds: [campaignEpisodeId(1), campaignEpisodeId(3)],
        seriesId: SERIES_ID,
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episode-free-windows`
    );
    expect(result).toEqual({
      message: "Added a free reading period to 2 episodes.",
      ok: true,
    });
  });

  it("reads the period's wall clocks in the tenant time zone", async () => {
    mockReadTenantTimeZone.mockResolvedValue("America/Los_Angeles");

    const { createSeriesFreeWindowsAction } = await import("./actions");

    // Zone-less wall clocks, as posted by <input type="datetime-local">, on
    // either side of the switch to daylight saving time.
    await createSeriesFreeWindowsAction(
      null,
      bulkFormData({
        ends_at: "2026-03-08T10:00",
        starts_at: "2026-03-07T10:00",
        target: "all",
      })
    );

    expect(mockCreateSeriesFreeWindows).toHaveBeenCalledWith(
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

  it("names the first episodes of the series", async () => {
    const { createSeriesFreeWindowsAction } = await import("./actions");
    await createSeriesFreeWindowsAction(
      null,
      bulkFormData({ first_count: "2", target: "first" })
    );

    expect(mockCreateSeriesFreeWindows).toHaveBeenCalledWith(
      expect.objectContaining({
        episodeIds: [campaignEpisodeId(1), campaignEpisodeId(2)],
      }),
      "en"
    );
  });

  it("names no episode for the whole series", async () => {
    const { createSeriesFreeWindowsAction } = await import("./actions");
    await createSeriesFreeWindowsAction(null, bulkFormData({ target: "all" }));

    expect(mockCreateSeriesFreeWindows).toHaveBeenCalledWith(
      expect.objectContaining({ episodeIds: undefined }),
      "en"
    );
  });

  it("asks for a check when no episode is checked", async () => {
    const { createSeriesFreeWindowsAction } = await import("./actions");

    const result = await createSeriesFreeWindowsAction(
      null,
      bulkFormData({ episode_ids: "[]", target: "selected" })
    );

    expect(result).toEqual({
      message: "Select at least one episode on the list.",
      ok: false,
    });
    expect(mockCreateSeriesFreeWindows).not.toHaveBeenCalled();
  });

  it("refuses the selection when a checked episode has left the series", async () => {
    const { createSeriesFreeWindowsAction } = await import("./actions");

    const result = await createSeriesFreeWindowsAction(
      null,
      bulkFormData({
        episode_ids: JSON.stringify([
          campaignEpisodeId(1),
          "018f0e6a-3000-7000-8000-0000000000ff",
        ]),
        target: "selected",
      })
    );

    expect(result).toEqual({
      message:
        "One of the chosen episodes is no longer in this series. Reload the page and try again.",
      ok: false,
    });
    expect(mockCreateSeriesFreeWindows).not.toHaveBeenCalled();
  });

  it("says a series with no episodes has none, rather than asking for a check", async () => {
    mockListAllEpisodes.mockResolvedValueOnce({ episodes: [], ok: true });

    const { createSeriesFreeWindowsAction } = await import("./actions");

    const result = await createSeriesFreeWindowsAction(
      null,
      bulkFormData({ target: "all" })
    );

    expect(result).toEqual({
      message: "This series has no episodes yet.",
      ok: false,
    });
  });

  it("refuses a count of first episodes outside the bound", async () => {
    const { createSeriesFreeWindowsAction } = await import("./actions");

    const result = await createSeriesFreeWindowsAction(
      null,
      bulkFormData({ first_count: "0", target: "first" })
    );

    expect(result).toEqual({
      fieldErrors: {
        first_count: "Enter a number of episodes from 1 to 1,000.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("refuses a target the form could not have offered", async () => {
    const { createSeriesFreeWindowsAction } = await import("./actions");

    const result = await createSeriesFreeWindowsAction(
      null,
      bulkFormData({ target: "random" })
    );

    expect(result).toMatchObject({ ok: false });
    expect(mockCreateSeriesFreeWindows).not.toHaveBeenCalled();
  });

  it("sends nothing when the series' episodes cannot be read", async () => {
    mockListAllEpisodes.mockResolvedValueOnce({
      message: "The episodes could not be read.",
      ok: false,
    });

    const { createSeriesFreeWindowsAction } = await import("./actions");

    const result = await createSeriesFreeWindowsAction(
      null,
      bulkFormData({ target: "all" })
    );

    expect(result).toEqual({
      message: "The episodes could not be read.",
      ok: false,
    });
    expect(mockCreateSeriesFreeWindows).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  describe("at the most episodes one free window may cover", () => {
    beforeEach(() => {
      mockListAllEpisodes.mockResolvedValue({
        episodes: manyEpisodes,
        ok: true,
      });
    });

    it("sends a selection of 1000 episodes", async () => {
      const { createSeriesFreeWindowsAction } = await import("./actions");

      const result = await createSeriesFreeWindowsAction(
        null,
        bulkFormData({ episode_ids: manyEpisodeIds(1000), target: "selected" })
      );

      expect(result).toEqual({
        message: "Added a free reading period to 1,000 episodes.",
        ok: true,
      });
      expect(mockCreateSeriesFreeWindows).toHaveBeenCalledOnce();
    });

    it("refuses a selection of 1001 episodes", async () => {
      const { createSeriesFreeWindowsAction } = await import("./actions");

      const result = await createSeriesFreeWindowsAction(
        null,
        bulkFormData({ episode_ids: manyEpisodeIds(1001), target: "selected" })
      );

      expect(result).toEqual({
        message:
          "A free reading period can cover at most 1,000 episodes at once.",
        ok: false,
      });
      expect(mockCreateSeriesFreeWindows).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    });
  });

  it("leaves the tag alone when the API refuses the campaign", async () => {
    mockCreateSeriesFreeWindows.mockResolvedValueOnce({
      message: "overlaps",
      ok: false,
    });

    const { createSeriesFreeWindowsAction } = await import("./actions");

    const result = await createSeriesFreeWindowsAction(
      null,
      bulkFormData({ target: "all" })
    );

    expect(result).toEqual({ message: "overlaps", ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("says that the approved episodes it covered are in review again", async () => {
    const approved = {
      id: campaignEpisodeId(1),
      reviewState: "approved",
      status: "scheduled",
    };

    mockListAllEpisodes
      .mockResolvedValueOnce({ episodes: [approved], ok: true })
      .mockResolvedValueOnce({
        episodes: [{ ...approved, reviewState: "in_review" }],
        ok: true,
      });
    mockCreateSeriesFreeWindows.mockResolvedValueOnce({
      freeWindows: [{ episodeId: campaignEpisodeId(1) }],
      ok: true,
    });

    const { createSeriesFreeWindowsAction } = await import("./actions");

    const result = await createSeriesFreeWindowsAction(
      null,
      bulkFormData({
        episode_ids: JSON.stringify([campaignEpisodeId(1)]),
        target: "selected",
      })
    );

    expect(result).toEqual({
      message:
        "Added a free reading period to 1 episode. It is in review again and will not be published until a Tenant admin approves it.",
      ok: true,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
  });
});

describe("createSeriesCampaignPricesAction", () => {
  const SERIES_ID = "018f0e6a-2000-7000-8000-000000000001";
  const startsAt = "2026-03-01T01:00:00Z";
  const endsAt = "2026-03-02T01:00:00Z";

  const bulkFormData = (fields: Record<string, string>): FormData => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("series_id", SERIES_ID);
    formData.set("starts_at", startsAt);
    formData.set("ends_at", endsAt);
    formData.set("price", "300");
    formData.set("price_currency", "JPY");
    formData.set(
      "episode_ids",
      JSON.stringify([campaignEpisodeId(3), campaignEpisodeId(1)])
    );

    for (const [name, value] of Object.entries(fields)) {
      formData.set(name, value);
    }

    return formData;
  };

  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("UTC");
    mockGetAccessToken.mockResolvedValue("session-token");
    mockListAllEpisodes.mockResolvedValue({
      episodes: [1, 2, 3].map((n) => ({ id: campaignEpisodeId(n) })),
      ok: true,
    });
    mockCreateSeriesCampaignPrices.mockImplementation(
      (input: { episodeIds: string[] }) =>
        Promise.resolve({
          campaignPrices: input.episodeIds.map(() => ({})),
          ok: true,
        })
    );
  });

  it("schedules the checked episodes in reading order and clears the campaigns' tag", async () => {
    const { createSeriesCampaignPricesAction } = await import("./actions");

    const result = await createSeriesCampaignPricesAction(
      null,
      bulkFormData({})
    );

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockCreateSeriesCampaignPrices).toHaveBeenCalledWith(
      {
        endsAt,
        startsAt,
        currency: "JPY",
        episodeIds: [campaignEpisodeId(1), campaignEpisodeId(3)],
        price: 300,
        seriesId: SERIES_ID,
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episode-campaign-prices`
    );
    expect(result).toEqual({
      message: "Added a campaign price to 2 episodes.",
      ok: true,
    });
  });

  it("reads the period's wall clocks in the tenant time zone", async () => {
    mockReadTenantTimeZone.mockResolvedValue("America/Los_Angeles");

    const { createSeriesCampaignPricesAction } = await import("./actions");

    // Zone-less wall clocks, as posted by <input type="datetime-local">, on
    // either side of the switch to daylight saving time.
    await createSeriesCampaignPricesAction(
      null,
      bulkFormData({
        ends_at: "2026-03-08T10:00",
        starts_at: "2026-03-07T10:00",
      })
    );

    expect(mockCreateSeriesCampaignPrices).toHaveBeenCalledWith(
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

  it("asks for a check when no episode is checked", async () => {
    const { createSeriesCampaignPricesAction } = await import("./actions");

    const result = await createSeriesCampaignPricesAction(
      null,
      bulkFormData({ episode_ids: "[]" })
    );

    expect(result).toEqual({
      message: "Select at least one episode on the list.",
      ok: false,
    });
    expect(mockCreateSeriesCampaignPrices).not.toHaveBeenCalled();
  });

  it("refuses the selection when a checked episode has left the series", async () => {
    const { createSeriesCampaignPricesAction } = await import("./actions");

    const result = await createSeriesCampaignPricesAction(
      null,
      bulkFormData({
        episode_ids: JSON.stringify([
          campaignEpisodeId(1),
          "018f0e6a-3000-7000-8000-0000000000ff",
        ]),
      })
    );

    expect(result).toEqual({
      message:
        "One of the chosen episodes is no longer in this series. Reload the page and try again.",
      ok: false,
    });
    expect(mockCreateSeriesCampaignPrices).not.toHaveBeenCalled();
  });

  it("refuses a price of zero, which would make the episodes free", async () => {
    const { createSeriesCampaignPricesAction } = await import("./actions");

    const result = await createSeriesCampaignPricesAction(
      null,
      bulkFormData({ price: "0" })
    );

    expect(result).toEqual({
      fieldErrors: {
        price:
          "Campaign price must be more than 0, with no more decimal places than the currency has.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateSeriesCampaignPrices).not.toHaveBeenCalled();
  });

  it("refuses a period that has already ended without calling the API", async () => {
    const { createSeriesCampaignPricesAction } = await import("./actions");

    const result = await createSeriesCampaignPricesAction(
      null,
      bulkFormData({
        ends_at: NOW,
        starts_at: "2026-02-28T00:00:00Z",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        ends_at:
          "Enter an end that is after the start and still in the future.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateSeriesCampaignPrices).not.toHaveBeenCalled();
  });

  it("sends nothing when the series' episodes cannot be read", async () => {
    mockListAllEpisodes.mockResolvedValueOnce({
      message: "The episodes could not be read.",
      ok: false,
    });

    const { createSeriesCampaignPricesAction } = await import("./actions");

    const result = await createSeriesCampaignPricesAction(
      null,
      bulkFormData({})
    );

    expect(result).toEqual({
      message: "The episodes could not be read.",
      ok: false,
    });
    expect(mockCreateSeriesCampaignPrices).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  describe("at the most episodes one campaign price may cover", () => {
    beforeEach(() => {
      mockListAllEpisodes.mockResolvedValue({
        episodes: manyEpisodes,
        ok: true,
      });
    });

    it("sends a selection of 1000 episodes", async () => {
      const { createSeriesCampaignPricesAction } = await import("./actions");

      const result = await createSeriesCampaignPricesAction(
        null,
        bulkFormData({ episode_ids: manyEpisodeIds(1000) })
      );

      expect(result).toEqual({
        message: "Added a campaign price to 1,000 episodes.",
        ok: true,
      });
      expect(mockCreateSeriesCampaignPrices).toHaveBeenCalledOnce();
    });

    it("refuses a selection of 1001 episodes", async () => {
      const { createSeriesCampaignPricesAction } = await import("./actions");

      const result = await createSeriesCampaignPricesAction(
        null,
        bulkFormData({ episode_ids: manyEpisodeIds(1001) })
      );

      expect(result).toEqual({
        message: "A campaign price can cover at most 1,000 episodes at once.",
        ok: false,
      });
      expect(mockCreateSeriesCampaignPrices).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    });
  });

  it("leaves the tag alone when the API refuses the campaign", async () => {
    mockCreateSeriesCampaignPrices.mockResolvedValueOnce({
      message: "not cheaper",
      ok: false,
    });

    const { createSeriesCampaignPricesAction } = await import("./actions");

    const result = await createSeriesCampaignPricesAction(
      null,
      bulkFormData({})
    );

    expect(result).toEqual({ message: "not cheaper", ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("says that the approved episodes it covered are in review again", async () => {
    const approved = {
      id: campaignEpisodeId(1),
      reviewState: "approved",
      status: "scheduled",
    };

    mockListAllEpisodes
      .mockResolvedValueOnce({ episodes: [approved], ok: true })
      .mockResolvedValueOnce({
        episodes: [{ ...approved, reviewState: "in_review" }],
        ok: true,
      });
    mockCreateSeriesCampaignPrices.mockResolvedValueOnce({
      campaignPrices: [{ episodeId: campaignEpisodeId(1) }],
      ok: true,
    });

    const { createSeriesCampaignPricesAction } = await import("./actions");

    const result = await createSeriesCampaignPricesAction(
      null,
      bulkFormData({
        episode_ids: JSON.stringify([campaignEpisodeId(1)]),
      })
    );

    expect(result).toEqual({
      message:
        "Added a campaign price to 1 episode. It is in review again and will not be published until a Tenant admin approves it.",
      ok: true,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:episodes`);
  });
});

/** The fields the series-wide free window and campaign price forms post. */
const campaignFormData = (): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("series_id", "018f0e6a-2000-7000-8000-000000000001");
  formData.set("starts_at", "2026-03-01T01:00:00Z");
  formData.set("ends_at", "2026-03-02T01:00:00Z");
  formData.set("price", "300");
  formData.set("price_currency", "JPY");
  formData.set("target", "selected");
  formData.set(
    "episode_ids",
    JSON.stringify([campaignEpisodeId(1), campaignEpisodeId(2)])
  );

  return formData;
};

const expectNothingSent = () => {
  expect(mockCreateEpisode).not.toHaveBeenCalled();
  expect(mockReorderEpisodePage).not.toHaveBeenCalled();
  expect(mockBulkEditEpisodeCredits).not.toHaveBeenCalled();
  expect(mockCreateSeriesFreeWindows).not.toHaveBeenCalled();
  expect(mockCreateSeriesCampaignPrices).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("UTC");
    mockGetAccessToken.mockResolvedValue("session-token");
    mockListAllEpisodes.mockResolvedValue({
      episodes: fortyEpisodes,
      ok: true,
    });
  });

  const writes = [
    [
      "createEpisodeAction",
      async (actions: typeof import("./actions")) =>
        await actions.createEpisodeAction(null, createEpisodeFormData()),
    ],
    [
      "reorderEpisodesAction",
      async (actions: typeof import("./actions")) =>
        await actions.reorderEpisodesAction(reorderFormData()),
    ],
    [
      "bulkEditEpisodeCreditsAction",
      async (actions: typeof import("./actions")) =>
        await actions.bulkEditEpisodeCreditsAction(null, bulkCreditFormData()),
    ],
    [
      "createSeriesFreeWindowsAction",
      async (actions: typeof import("./actions")) =>
        await actions.createSeriesFreeWindowsAction(null, campaignFormData()),
    ],
    [
      "createSeriesCampaignPricesAction",
      async (actions: typeof import("./actions")) =>
        await actions.createSeriesCampaignPricesAction(
          null,
          campaignFormData()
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
      expect(mockListAllEpisodes).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken, mockRedirect);

      await expectSignInRedirect(run(await import("./actions")));

      expectNothingSent();
    }
  );
});

describe("an operator the tenant turns away", () => {
  const loginRedirect = new Error("NEXT_REDIRECT");

  beforeEach(() => {
    vi.resetModules();
    mockReadTenantTimeZone.mockResolvedValue("UTC");
    mockGetAccessToken.mockResolvedValue("session-token");
    mockVerifyAdminSession.mockRejectedValueOnce(loginRedirect);
  });

  // The tenant is the one the client sent, and every list below is read with
  // the service credential, which answers for any tenant.
  it.each([
    [
      "listEpisodeCreditRangeOptionsAction",
      async (actions: typeof import("./actions")) =>
        await actions.listEpisodeCreditRangeOptionsAction(
          TENANT_ID,
          "018f0e6a-2000-7000-8000-000000000001"
        ),
    ],
    [
      "bulkEditEpisodeCreditsAction",
      async (actions: typeof import("./actions")) =>
        await actions.bulkEditEpisodeCreditsAction(null, bulkCreditFormData()),
    ],
    [
      "createSeriesFreeWindowsAction",
      async (actions: typeof import("./actions")) =>
        await actions.createSeriesFreeWindowsAction(null, campaignFormData()),
    ],
    [
      "createSeriesCampaignPricesAction",
      async (actions: typeof import("./actions")) =>
        await actions.createSeriesCampaignPricesAction(
          null,
          campaignFormData()
        ),
    ],
  ])("%s reads and writes nothing for the tenant", async (_name, run) => {
    await expect(run(await import("./actions"))).rejects.toBe(loginRedirect);

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockListAllEpisodes).not.toHaveBeenCalled();
    expect(mockListAllCreators).not.toHaveBeenCalled();
    expect(mockListCreatorRoles).not.toHaveBeenCalled();
    expect(mockBulkEditEpisodeCredits).not.toHaveBeenCalled();
    expect(mockCreateSeriesFreeWindows).not.toHaveBeenCalled();
    expect(mockCreateSeriesCampaignPrices).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});
