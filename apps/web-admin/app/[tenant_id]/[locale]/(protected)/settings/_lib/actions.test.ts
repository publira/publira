import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockGetAccessToken,
  mockRequestAdminEmailChange,
  mockUpdateTag,
  mockUpdateTenantAgeVerification,
  mockUpdateTenantCommentSettings,
  mockUpdateTenantCrawlerSettings,
  mockUpdateTenantCreatorPageSettings,
  mockUpdateTenantEmailRejectionSettings,
  mockUpdateTenantEpisodeImageSettings,
  mockUpdateTenantEpisodeReviewSettings,
  mockUpdateTenantLegalPages,
  mockUpdateTenantLocales,
  mockUpdateTenantSignUpSettings,
  mockUpdateTenantSiteSettings,
  mockUpdateTenantSiteVerification,
  mockUpdateTenantTaxSettings,
  mockUpdateTenantTimezone,
  mockForgetTenantRouting,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockRequestAdminEmailChange: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUpdateTenantAgeVerification: vi.fn(),
  mockUpdateTenantCommentSettings: vi.fn(),
  mockUpdateTenantCrawlerSettings: vi.fn(),
  mockUpdateTenantCreatorPageSettings: vi.fn(),
  mockUpdateTenantEmailRejectionSettings: vi.fn(),
  mockUpdateTenantEpisodeImageSettings: vi.fn(),
  mockUpdateTenantEpisodeReviewSettings: vi.fn(),
  mockUpdateTenantLegalPages: vi.fn(),
  mockUpdateTenantLocales: vi.fn(),
  mockUpdateTenantSignUpSettings: vi.fn(),
  mockUpdateTenantSiteSettings: vi.fn(),
  mockUpdateTenantSiteVerification: vi.fn(),
  mockUpdateTenantTaxSettings: vi.fn(),
  mockUpdateTenantTimezone: vi.fn(),
  mockForgetTenantRouting: vi.fn(),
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

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/access-ticket", () => ({
  accessTicketsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:access-tickets`,
}));

vi.mock("#lib/episode", () => ({
  episodesCacheTag: (tenantId: string) => `tenant:${tenantId}:episodes`,
}));

vi.mock("#lib/purchase", () => ({
  purchasesCacheTag: (tenantId: string) => `tenant:${tenantId}:purchases`,
}));

vi.mock("#lib/series", () => ({
  seriesListCacheTag: (tenantId: string) => `tenant:${tenantId}:console-series`,
}));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/auth", () => ({
  requestAdminEmailChange: mockRequestAdminEmailChange,
}));

vi.mock("#lib/genre", () => ({
  genresCacheTag: (tenantId: string) => `tenant:${tenantId}:console-genres`,
}));

vi.mock("#lib/public-api", () => ({
  tenantSiteCacheTag: (tenantId: string) => `tenant:${tenantId}:site`,
}));

vi.mock("#lib/site-settings", () => ({
  tenantSiteSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:site-settings`,
  updateTenantSiteSettings: mockUpdateTenantSiteSettings,
}));

vi.mock("#lib/tenant", () => ({
  forgetTenantRouting: mockForgetTenantRouting,
}));

vi.mock("#lib/tenant-locales", () => ({
  updateTenantLocales: mockUpdateTenantLocales,
}));

vi.mock("#lib/tenant-age-verification", () => ({
  tenantAgeVerificationCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:age-verification`,
  updateTenantAgeVerification: mockUpdateTenantAgeVerification,
}));

vi.mock("#lib/tenant-comment-settings", () => ({
  tenantCommentSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:comment-settings`,
  updateTenantCommentSettings: mockUpdateTenantCommentSettings,
}));

vi.mock("#lib/tenant-crawler-settings", () => ({
  tenantCrawlerSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:console-crawler-settings`,
  updateTenantCrawlerSettings: mockUpdateTenantCrawlerSettings,
}));

vi.mock("#lib/tenant-episode-image-settings", () => ({
  tenantEpisodeImageSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:episode-image-settings`,
  updateTenantEpisodeImageSettings: mockUpdateTenantEpisodeImageSettings,
}));

vi.mock("#lib/tenant-episode-review-settings", () => ({
  tenantEpisodeReviewSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:episode-review-settings`,
  updateTenantEpisodeReviewSettings: mockUpdateTenantEpisodeReviewSettings,
}));

vi.mock("#lib/tenant-creator-page-settings", () => ({
  tenantCreatorPageSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:creator-page-settings`,
  updateTenantCreatorPageSettings: mockUpdateTenantCreatorPageSettings,
}));

vi.mock("#lib/tenant-email-rejection-settings", () => ({
  tenantEmailRejectionSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:email-rejection-settings`,
  updateTenantEmailRejectionSettings: mockUpdateTenantEmailRejectionSettings,
}));

vi.mock("#lib/tenant-legal-pages", () => ({
  tenantLegalPagesCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:legal-pages`,
  updateTenantLegalPages: mockUpdateTenantLegalPages,
}));

vi.mock("#lib/tenant-sign-up-settings", () => ({
  tenantSignUpSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:sign-up-settings`,
  updateTenantSignUpSettings: mockUpdateTenantSignUpSettings,
}));

vi.mock("#lib/tenant-site-verification", () => ({
  tenantSiteVerificationCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:site-verification`,
  updateTenantSiteVerification: mockUpdateTenantSiteVerification,
}));

vi.mock("#lib/tenant-tax-settings", () => ({
  tenantTaxSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:tax-settings`,
  updateTenantTaxSettings: mockUpdateTenantTaxSettings,
}));

vi.mock("#lib/tenant-timezone", () => ({
  updateTenantTimezone: mockUpdateTenantTimezone,
}));

const TENANT_ID = "018f1010-0001-7000-8000-000000000001";

const NOT_A_TENANT = "tenant_id is missing or is not a tenant id";

const textFormData = (values: Record<string, string>): FormData => {
  const formData = new FormData();

  for (const [name, value] of Object.entries(values)) {
    formData.set(name, value);
  }

  return formData;
};

const importActions = async () => ({
  ...(await import("./age-verification-actions")),
  ...(await import("./comment-settings-actions")),
  ...(await import("./crawler-settings-actions")),
  ...(await import("./creator-page-settings-actions")),
  ...(await import("./email-change-actions")),
  ...(await import("./email-rejection-actions")),
  ...(await import("./episode-image-settings-actions")),
  ...(await import("./episode-review-settings-actions")),
  ...(await import("./legal-pages-actions")),
  ...(await import("./locales-actions")),
  ...(await import("./sign-up-settings-actions")),
  ...(await import("./site-settings-actions")),
  ...(await import("./site-verification-actions")),
  ...(await import("./tax-settings-actions")),
  ...(await import("./timezone-actions")),
});

type Actions = Awaited<ReturnType<typeof importActions>>;

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await importActions();
});

describe("updateTenantTimezoneAction", () => {
  beforeEach(() => {
    vi.resetModules();
    // `withAdminSessionReauth` resolves the session before the mutation runs;
    // without a token every Action under test would redirect to /login.
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("saves a valid IANA name and revalidates the cache tag", async () => {
    mockUpdateTenantTimezone.mockResolvedValueOnce({
      ok: true,
      timezone: "America/Los_Angeles",
    });

    const { updateTenantTimezoneAction } = await import("./timezone-actions");

    const result = await updateTenantTimezoneAction(
      null,
      textFormData({
        tenant_id: TENANT_ID,
        timezone: "America/Los_Angeles",
      })
    );

    expect(result).toEqual({
      message: "The time zone was saved.",
      ok: true,
    });
    expect(mockUpdateTenantTimezone).toHaveBeenCalledWith(
      {
        tenantId: TENANT_ID,
        timezone: "America/Los_Angeles",
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:site`);
  });

  it("saves an alias that is not enumerated just as the server does", async () => {
    mockUpdateTenantTimezone.mockResolvedValueOnce({
      ok: true,
      timezone: "Asia/Calcutta",
    });

    const { updateTenantTimezoneAction } = await import("./timezone-actions");

    const result = await updateTenantTimezoneAction(
      null,
      textFormData({ tenant_id: TENANT_ID, timezone: "Asia/Calcutta" })
    );

    expect(result).toEqual({
      message: "The time zone was saved.",
      ok: true,
    });
    expect(mockUpdateTenantTimezone).toHaveBeenCalledWith(
      {
        tenantId: TENANT_ID,
        timezone: "Asia/Calcutta",
      },
      "en"
    );
  });

  it.each([
    { label: "an unknown IANA name", timezone: "Asia/Nowhere" },
    // Go's time.LoadLocation accepts `Local`, but it names the API process's
    // own zone rather than anything a tenant could be set to. An offset
    // notation is the mirror image: only Temporal accepts one.
    {
      label: "Local, which names the zone of the server process",
      timezone: "Local",
    },
    { label: "an offset notation", timezone: "+09:00" },
  ])("rejects $label without calling the API", async ({ timezone }) => {
    const { updateTenantTimezoneAction } = await import("./timezone-actions");

    const result = await updateTenantTimezoneAction(
      null,
      textFormData({ tenant_id: TENANT_ID, timezone })
    );

    expect(result).toEqual({
      message: "Select a valid time zone.",
      ok: false,
    });
    expect(mockUpdateTenantTimezone).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("asks for a choice when the form is submitted with nothing selected", async () => {
    const { updateTenantTimezoneAction } = await import("./timezone-actions");

    const result = await updateTenantTimezoneAction(
      null,
      textFormData({ tenant_id: TENANT_ID, timezone: "  " })
    );

    expect(result).toEqual({
      message: "Select a time zone.",
      ok: false,
    });
    expect(mockUpdateTenantTimezone).not.toHaveBeenCalled();
  });

  it("does not save when the tenant id is missing", async () => {
    const { updateTenantTimezoneAction } = await import("./timezone-actions");

    await expect(
      updateTenantTimezoneAction(null, textFormData({ timezone: "UTC" }))
    ).rejects.toThrow(NOT_A_TENANT);
    expect(mockUpdateTenantTimezone).not.toHaveBeenCalled();
  });

  it("returns the message and leaves the cache tag alone when the save fails", async () => {
    mockUpdateTenantTimezone.mockResolvedValueOnce({
      message: "You do not have permission.",
      ok: false,
    });

    const { updateTenantTimezoneAction } = await import("./timezone-actions");

    const result = await updateTenantTimezoneAction(
      null,
      textFormData({ tenant_id: TENANT_ID, timezone: "UTC" })
    );

    expect(result).toEqual({
      message: "You do not have permission.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

/** A form as the languages card submits it: one entry per offered language. */
const localesFormData = (values: {
  defaultLocale?: string;
  supportedLocales: readonly string[];
  tenantId?: string;
}): FormData => {
  const formData = new FormData();

  if (values.tenantId !== undefined) {
    formData.set("tenant_id", values.tenantId);
  }

  if (values.defaultLocale !== undefined) {
    formData.set("default_locale", values.defaultLocale);
  }

  for (const code of values.supportedLocales) {
    formData.append("supported_locales", code);
  }

  return formData;
};

describe("updateTenantLocalesAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("saves the default with the languages offered and revalidates the cache tags", async () => {
    mockUpdateTenantLocales.mockResolvedValueOnce({
      defaultLocale: "en",
      ok: true,
      supportedLocales: ["ja", "en"],
    });

    const { updateTenantLocalesAction } = await import("./locales-actions");

    const result = await updateTenantLocalesAction(
      null,
      localesFormData({
        defaultLocale: "en",
        supportedLocales: ["ja", "en"],
        tenantId: TENANT_ID,
      })
    );

    expect(result).toEqual({
      message: "The languages were saved.",
      ok: true,
    });
    expect(mockUpdateTenantLocales).toHaveBeenCalledWith(
      {
        defaultLocale: "en",
        supportedLocales: ["ja", "en"],
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag.mock.calls.map(([tag]) => tag).toSorted()).toEqual([
      `tenant:${TENANT_ID}:access-tickets`,
      `tenant:${TENANT_ID}:console-announcements`,
      `tenant:${TENANT_ID}:console-genres`,
      `tenant:${TENANT_ID}:console-pages`,
      `tenant:${TENANT_ID}:console-series`,
      `tenant:${TENANT_ID}:episodes`,
      `tenant:${TENANT_ID}:purchases`,
      `tenant:${TENANT_ID}:site`,
    ]);
    expect(mockForgetTenantRouting).toHaveBeenCalledExactlyOnceWith(TENANT_ID);
  });

  it.each([
    { label: "an unknown locale", locale: "fr" },
    { label: "an uppercase code", locale: "EN" },
    { label: "a BCP 47 tag", locale: "ja-JP" },
    { label: "an empty string", locale: "  " },
  ])(
    "rejects $label as the default without calling the API",
    async ({ locale }) => {
      const { updateTenantLocalesAction } = await import("./locales-actions");

      const result = await updateTenantLocalesAction(
        null,
        localesFormData({
          defaultLocale: locale,
          supportedLocales: [locale],
          tenantId: TENANT_ID,
        })
      );

      expect(result).toEqual({
        fieldErrors: {
          default_locale: "Select a language.",
          supported_locales: "Choose the languages offered from the list.",
        },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockUpdateTenantLocales).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockForgetTenantRouting).not.toHaveBeenCalled();
    }
  );

  it("rejects an offered language this build does not serve", async () => {
    const { updateTenantLocalesAction } = await import("./locales-actions");

    const result = await updateTenantLocalesAction(
      null,
      localesFormData({
        defaultLocale: "en",
        supportedLocales: ["en", "fr"],
        tenantId: TENANT_ID,
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        supported_locales: "Choose the languages offered from the list.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantLocales).not.toHaveBeenCalled();
    expect(mockForgetTenantRouting).not.toHaveBeenCalled();
  });

  // The form always sends the default among the languages offered, so a set
  // without it is a tampered request, refused before it reaches the API.
  it.each([
    { label: "a set that leaves the default out", supportedLocales: ["ja"] },
    { label: "an empty set", supportedLocales: [] },
  ])("refuses $label", async ({ supportedLocales }) => {
    const { updateTenantLocalesAction } = await import("./locales-actions");

    const result = await updateTenantLocalesAction(
      null,
      localesFormData({
        supportedLocales,
        defaultLocale: "en",
        tenantId: TENANT_ID,
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        supported_locales:
          "The default language must be one of the languages offered.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantLocales).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockForgetTenantRouting).not.toHaveBeenCalled();
  });

  it("does not save when the tenant id is missing", async () => {
    const { updateTenantLocalesAction } = await import("./locales-actions");

    await expect(
      updateTenantLocalesAction(
        null,
        localesFormData({ defaultLocale: "en", supportedLocales: ["en"] })
      )
    ).rejects.toThrow(NOT_A_TENANT);
    expect(mockUpdateTenantLocales).not.toHaveBeenCalled();
    expect(mockForgetTenantRouting).not.toHaveBeenCalled();
  });

  it("returns the message and leaves the cache tag alone when the save fails", async () => {
    mockUpdateTenantLocales.mockResolvedValueOnce({
      message: "You do not have permission.",
      ok: false,
    });

    const { updateTenantLocalesAction } = await import("./locales-actions");

    const result = await updateTenantLocalesAction(
      null,
      localesFormData({
        defaultLocale: "en",
        supportedLocales: ["en"],
        tenantId: TENANT_ID,
      })
    );

    expect(result).toEqual({
      message: "You do not have permission.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockForgetTenantRouting).not.toHaveBeenCalled();
  });
});

/** The card's form, which posts all three texts, empty ones included. */
const siteSettingsFormData = (values: Record<string, string> = {}): FormData =>
  textFormData({
    copyright_text: "",
    site_description: "",
    site_tagline: "",
    tenant_id: TENANT_ID,
    ...values,
  });

describe("updateSiteSettingsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("clears the site settings tag so the saved copy is on the screen at once", async () => {
    mockUpdateTenantSiteSettings.mockResolvedValueOnce({
      ok: true,
      settings: {
        copyrightText: "Copyright 2026 Acme Inc.",
        siteDescription: "A description",
        siteTagline: "A tagline",
      },
    });

    const { updateSiteSettingsAction } =
      await import("./site-settings-actions");

    const result = await updateSiteSettingsAction(
      null,
      textFormData({
        copyright_text: "Copyright 2026 Acme Inc.",
        site_description: "A description",
        site_tagline: "A tagline",
        tenant_id: TENANT_ID,
      })
    );

    expect(result).toEqual({
      message: "The settings were saved.",
      ok: true,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:site-settings`
    );
  });

  it("saves the copy in the language of the tab it was sent from", async () => {
    mockUpdateTenantSiteSettings.mockResolvedValueOnce({
      ok: true,
      settings: {
        copyrightText: "",
        siteDescription: "",
        siteTagline: "Read in English",
      },
    });

    const { updateSiteSettingsAction } =
      await import("./site-settings-actions");

    await updateSiteSettingsAction(
      null,
      textFormData({
        copyright_text: "",
        site_description: "",
        site_tagline: "Read in English",
        tenant_id: TENANT_ID,
        translation_locale: "en",
      })
    );

    expect(mockUpdateTenantSiteSettings).toHaveBeenCalledWith(
      {
        copyrightText: "",
        siteDescription: "",
        siteTagline: "Read in English",
        tenantId: TENANT_ID,
        translationLocale: "en",
      },
      "en"
    );
  });

  it("saves the default language's copy from a card without tabs", async () => {
    mockUpdateTenantSiteSettings.mockResolvedValueOnce({
      ok: true,
      settings: { copyrightText: "", siteDescription: "", siteTagline: "" },
    });

    const { updateSiteSettingsAction } =
      await import("./site-settings-actions");

    await updateSiteSettingsAction(
      null,
      siteSettingsFormData({ translation_locale: "" })
    );

    expect(mockUpdateTenantSiteSettings).toHaveBeenCalledWith(
      expect.objectContaining({ translationLocale: undefined }),
      "en"
    );
  });

  it("refuses a language this build does not serve without calling the API", async () => {
    const { updateSiteSettingsAction } =
      await import("./site-settings-actions");

    const result = await updateSiteSettingsAction(
      null,
      siteSettingsFormData({ translation_locale: "fr" })
    );

    expect(result).toEqual({
      fieldErrors: {
        translation_locale:
          "This site does not offer that language. Switch it on under Languages first.",
      },
      message:
        "This site does not offer that language. Switch it on under Languages first.",
      ok: false,
    });
    expect(mockUpdateTenantSiteSettings).not.toHaveBeenCalled();
  });

  it("leaves the cache alone when the save fails", async () => {
    mockUpdateTenantSiteSettings.mockResolvedValueOnce({
      message: "Could not save the settings. Please try again later.",
      ok: false,
    });

    const { updateSiteSettingsAction } =
      await import("./site-settings-actions");

    await updateSiteSettingsAction(
      null,
      siteSettingsFormData({ site_tagline: "A tagline" })
    );

    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a text posted as a file instead of saving over the copy", async () => {
    const formData = siteSettingsFormData();
    formData.set("site_tagline", new File(["A tagline"], "tagline.txt"));

    const { updateSiteSettingsAction } =
      await import("./site-settings-actions");

    const result = await updateSiteSettingsAction(null, formData);

    expect(result).toEqual({
      fieldErrors: {
        site_tagline: "Please check the information you entered.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantSiteSettings).not.toHaveBeenCalled();
  });
});

describe("updateTenantLegalPagesAction", () => {
  const termsPageId = "0194d3c6-6c3e-7a4a-8d2e-2f6a1b0c9d01";

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("writes both nominations, an empty one clearing its role, and revalidates the tag", async () => {
    mockUpdateTenantLegalPages.mockResolvedValueOnce({
      ok: true,
      pages: {},
    });

    const { updateTenantLegalPagesAction } =
      await import("./legal-pages-actions");

    const result = await updateTenantLegalPagesAction(
      null,
      textFormData({
        privacy_page_id: "",
        tenant_id: TENANT_ID,
        terms_page_id: termsPageId,
      })
    );

    expect(result).toEqual({
      message: "The terms and privacy policy were saved.",
      ok: true,
    });
    expect(mockUpdateTenantLegalPages).toHaveBeenCalledWith(
      { privacyPageId: "", tenantId: TENANT_ID, termsPageId },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:legal-pages`
    );
  });

  it("refuses a form that leaves a nomination out rather than clearing it", async () => {
    const { updateTenantLegalPagesAction } =
      await import("./legal-pages-actions");

    const result = await updateTenantLegalPagesAction(
      null,
      textFormData({ tenant_id: TENANT_ID, terms_page_id: termsPageId })
    );

    expect(result).toEqual({
      fieldErrors: { privacy_page_id: "Choose a page from the list." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantLegalPages).not.toHaveBeenCalled();
  });

  it("refuses a value that is not a page id without calling the API", async () => {
    const { updateTenantLegalPagesAction } =
      await import("./legal-pages-actions");

    const result = await updateTenantLegalPagesAction(
      null,
      textFormData({
        privacy_page_id: "privacy",
        tenant_id: TENANT_ID,
        terms_page_id: termsPageId,
      })
    );

    expect(result).toEqual({
      fieldErrors: { privacy_page_id: "Choose a page from the list." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantLegalPages).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("returns the API's refusal without revalidating", async () => {
    mockUpdateTenantLegalPages.mockResolvedValueOnce({
      message:
        "The page chosen as the terms of service is not published. Reload the page and choose again.",
      ok: false,
    });

    const { updateTenantLegalPagesAction } =
      await import("./legal-pages-actions");

    const result = await updateTenantLegalPagesAction(
      null,
      textFormData({
        privacy_page_id: "",
        tenant_id: TENANT_ID,
        terms_page_id: termsPageId,
      })
    );

    expect(result).toEqual({
      message:
        "The page chosen as the terms of service is not published. Reload the page and choose again.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const EMAIL_REJECTION_TENANT_ID = "018f1060-0001-7000-8000-000000000001";

/** The card's form: the switch while it is on, and one `entries` field per input. */
const emailRejectionFormData = (
  entries: string[],
  rejectDisposableDomains?: string,
  tenantId: string = EMAIL_REJECTION_TENANT_ID
): FormData => {
  const formData = textFormData({ tenant_id: tenantId });
  formData.set("revision", "4");

  for (const entry of entries) {
    formData.append("entries", entry);
  }

  if (rejectDisposableDomains !== undefined) {
    formData.set("reject_disposable_domains", rejectDisposableDomains);
  }

  return formData;
};

describe("updateTenantEmailRejectionAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("sends the switch and each non-blank field, then revalidates the tag", async () => {
    const saved = {
      disposableDomainListAvailable: true,
      ok: true,
      settings: {
        entries: ["refused.example", "someone@example.com"],
        rejectDisposableDomains: true,
      },
    };

    mockUpdateTenantEmailRejectionSettings.mockResolvedValueOnce(saved);

    const { updateTenantEmailRejectionAction } =
      await import("./email-rejection-actions");

    const result = await updateTenantEmailRejectionAction(
      null,
      emailRejectionFormData(
        [" Refused.Example ", "", "someone@example.com"],
        "on"
      )
    );

    expect(result).toEqual({
      message: "The refused email addresses were saved.",
      ok: true,
    });
    expect(mockUpdateTenantEmailRejectionSettings).toHaveBeenCalledWith(
      {
        entries: ["Refused.Example", "someone@example.com"],
        expectedRevision: 4n,
        rejectDisposableDomains: true,
        tenantId: EMAIL_REJECTION_TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${EMAIL_REJECTION_TENANT_ID}:email-rejection-settings`
    );
  });

  it("reads an absent switch as off and empty fields as clearing the list", async () => {
    mockUpdateTenantEmailRejectionSettings.mockResolvedValueOnce({
      disposableDomainListAvailable: false,
      ok: true,
      settings: { entries: [], rejectDisposableDomains: false },
    });

    const { updateTenantEmailRejectionAction } =
      await import("./email-rejection-actions");

    await updateTenantEmailRejectionAction(null, emailRejectionFormData([""]));

    expect(mockUpdateTenantEmailRejectionSettings).toHaveBeenCalledWith(
      {
        entries: [],
        expectedRevision: 4n,
        rejectDisposableDomains: false,
        tenantId: EMAIL_REJECTION_TENANT_ID,
      },
      "en"
    );
  });

  it("names the entry it refuses without calling the API", async () => {
    const { updateTenantEmailRejectionAction } =
      await import("./email-rejection-actions");

    const result = await updateTenantEmailRejectionAction(
      null,
      emailRejectionFormData(["refused.example", "not a domain"], "on")
    );

    const message = '"not a domain" is neither an email address nor a domain.';
    expect(result).toEqual({
      message: "Please check the information you entered.",
      fieldErrors: { entries: message },
      ok: false,
    });
    expect(mockUpdateTenantEmailRejectionSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", ""],
    ["not a tenant id", "not-a-tenant"],
  ])(
    "refuses a tenant id that is %s without calling the API",
    async (_, tenantId) => {
      const { updateTenantEmailRejectionAction } =
        await import("./email-rejection-actions");

      await expect(
        updateTenantEmailRejectionAction(
          null,
          emailRejectionFormData(["refused.example"], "on", tenantId)
        )
      ).rejects.toThrow(NOT_A_TENANT);
      expect(mockUpdateTenantEmailRejectionSettings).not.toHaveBeenCalled();
    }
  );

  it("puts the API's refusal of the list beside the field without revalidating", async () => {
    const message =
      "Check the list. Each entry must be one email address or domain, and at most 1000 can be listed.";

    mockUpdateTenantEmailRejectionSettings.mockResolvedValueOnce({
      message,
      entriesError: message,
      ok: false,
    });

    const { updateTenantEmailRejectionAction } =
      await import("./email-rejection-actions");

    const result = await updateTenantEmailRejectionAction(
      null,
      emailRejectionFormData(["xn--zz.com"])
    );

    expect(result).toEqual({
      message,
      fieldErrors: { entries: message },
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("shows the reload message on a revision conflict without revalidating", async () => {
    const message =
      "These email rejection settings changed elsewhere while this page was open. Reload the page and try again.";

    mockUpdateTenantEmailRejectionSettings.mockResolvedValueOnce({
      message,
      ok: false,
    });

    const { updateTenantEmailRejectionAction } =
      await import("./email-rejection-actions");

    await expect(
      updateTenantEmailRejectionAction(
        null,
        emailRejectionFormData(["refused.example"])
      )
    ).resolves.toEqual({ message, ok: false });
    expect(mockUpdateTenantEmailRejectionSettings).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 4n }),
      "en"
    );
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const CRAWLER_TENANT_ID = "018f1070-0001-7000-8000-000000000001";

/** The card's form: one box per ticked crawler, and one field per path input. */
const crawlerFormData = (
  userAgents: string[],
  paths: string[],
  tenantId: string = CRAWLER_TENANT_ID
): FormData => {
  const formData = textFormData({ tenant_id: tenantId });
  formData.set("revision", "4");

  for (const userAgent of userAgents) {
    formData.append("excluded_user_agents", userAgent);
  }

  for (const path of paths) {
    formData.append("excluded_paths", path);
  }

  return formData;
};

describe("updateTenantCrawlerSettingsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("sends the ticked crawlers and each non-blank path, then revalidates the tag", async () => {
    const settings = {
      excludedPaths: ["/drafts", "/members"],
      excludedUserAgents: ["GPTBot", "CCBot"],
    };

    mockUpdateTenantCrawlerSettings.mockResolvedValueOnce({
      ok: true,
      settings,
    });

    const { updateTenantCrawlerSettingsAction } =
      await import("./crawler-settings-actions");

    const result = await updateTenantCrawlerSettingsAction(
      null,
      crawlerFormData(["GPTBot", "CCBot"], [" /members/ ", "", "/drafts"])
    );

    expect(result).toEqual({
      message: "The crawler exclusions were saved.",
      ok: true,
    });
    expect(mockUpdateTenantCrawlerSettings).toHaveBeenCalledWith(
      {
        excludedPaths: ["/members/", "/drafts"],
        excludedUserAgents: ["GPTBot", "CCBot"],
        expectedRevision: 4n,
        tenantId: CRAWLER_TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${CRAWLER_TENANT_ID}:console-crawler-settings`
    );
  });

  it("reads no ticked box and empty fields as excluding nothing", async () => {
    mockUpdateTenantCrawlerSettings.mockResolvedValueOnce({
      ok: true,
      settings: { excludedPaths: [], excludedUserAgents: [] },
    });

    const { updateTenantCrawlerSettingsAction } =
      await import("./crawler-settings-actions");

    await updateTenantCrawlerSettingsAction(null, crawlerFormData([], [""]));

    expect(mockUpdateTenantCrawlerSettings).toHaveBeenCalledWith(
      {
        excludedPaths: [],
        excludedUserAgents: [],
        expectedRevision: 4n,
        tenantId: CRAWLER_TENANT_ID,
      },
      "en"
    );
  });

  it.each([
    [
      "drafts",
      '"drafts" is not a path. Start it with / and leave out spaces, *, $, ?, and #.',
    ],
    [
      "/sitemap/series",
      '"/sitemap/series" cannot be excluded, since crawlers need robots.txt and the sitemap to read the site.',
    ],
  ])(
    "names the path %s it refuses without calling the API",
    async (path, message) => {
      const { updateTenantCrawlerSettingsAction } =
        await import("./crawler-settings-actions");

      const result = await updateTenantCrawlerSettingsAction(
        null,
        crawlerFormData(["GPTBot"], ["/drafts", path])
      );

      expect(result).toEqual({
        message: "Please check the information you entered.",
        fieldErrors: { excluded_paths: message },
        ok: false,
      });
      expect(mockUpdateTenantCrawlerSettings).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it("refuses more paths than the server keeps without calling the API", async () => {
    const paths = Array.from({ length: 101 }, (_, index) => `/p${index}`);

    const { updateTenantCrawlerSettingsAction } =
      await import("./crawler-settings-actions");

    const result = await updateTenantCrawlerSettingsAction(
      null,
      crawlerFormData([], paths)
    );

    expect(result).toEqual({
      fieldErrors: { excluded_paths: "List at most 100 paths." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantCrawlerSettings).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", ""],
    ["not a tenant id", "not-a-tenant"],
  ])(
    "refuses a tenant id that is %s without calling the API",
    async (_, tenantId) => {
      const { updateTenantCrawlerSettingsAction } =
        await import("./crawler-settings-actions");

      await expect(
        updateTenantCrawlerSettingsAction(
          null,
          crawlerFormData(["GPTBot"], [], tenantId)
        )
      ).rejects.toThrow(NOT_A_TENANT);
      expect(mockUpdateTenantCrawlerSettings).not.toHaveBeenCalled();
    }
  );

  it("puts the API's refusal beside the part it refused without revalidating", async () => {
    const message =
      "Applebot can no longer be excluded. Reload the page and choose again.";

    mockUpdateTenantCrawlerSettings.mockResolvedValueOnce({
      message,
      fieldErrors: { excludedUserAgents: message },
      ok: false,
    });

    const { updateTenantCrawlerSettingsAction } =
      await import("./crawler-settings-actions");

    const result = await updateTenantCrawlerSettingsAction(
      null,
      crawlerFormData(["Applebot"], [])
    );

    expect(result).toEqual({
      message,
      fieldErrors: { excluded_user_agents: message },
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("shows the reload message on a revision conflict without revalidating", async () => {
    const message =
      "These crawler exclusions changed elsewhere while this page was open. Reload the page and try again.";

    mockUpdateTenantCrawlerSettings.mockResolvedValueOnce({
      message,
      ok: false,
    });

    const { updateTenantCrawlerSettingsAction } =
      await import("./crawler-settings-actions");

    await expect(
      updateTenantCrawlerSettingsAction(
        null,
        crawlerFormData(["GPTBot"], ["/drafts"])
      )
    ).resolves.toEqual({ message, ok: false });
    expect(mockUpdateTenantCrawlerSettings).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 4n }),
      "en"
    );
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updateTenantSignUpSettingsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("closes sign-up with the trimmed message and revalidates the tag", async () => {
    const settings = {
      closedMessage: "We open again in spring.",
      signUpOpen: false,
    };

    mockUpdateTenantSignUpSettings.mockResolvedValueOnce({
      ok: true,
      settings,
    });

    const { updateTenantSignUpSettingsAction } =
      await import("./sign-up-settings-actions");

    const result = await updateTenantSignUpSettingsAction(
      null,
      textFormData({
        closed_message: "  We open again in spring.  ",
        tenant_id: TENANT_ID,
      })
    );

    expect(result).toEqual({
      message:
        "Sign-up is closed. Visitors see your message in place of the sign-up form.",
      ok: true,
    });
    expect(mockUpdateTenantSignUpSettings).toHaveBeenCalledWith(
      {
        closedMessage: "We open again in spring.",
        signUpOpen: false,
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:sign-up-settings`
    );
  });

  it("opens sign-up while the switch posts on", async () => {
    const settings = { closedMessage: "Kept.", signUpOpen: true };
    mockUpdateTenantSignUpSettings.mockResolvedValueOnce({
      ok: true,
      settings,
    });

    const { updateTenantSignUpSettingsAction } =
      await import("./sign-up-settings-actions");

    const result = await updateTenantSignUpSettingsAction(
      null,
      textFormData({
        closed_message: "Kept.",
        sign_up_open: "on",
        tenant_id: TENANT_ID,
      })
    );

    expect(result).toEqual({
      message: "Sign-up is open. Visitors can create a reader account.",
      ok: true,
    });
    expect(mockUpdateTenantSignUpSettings).toHaveBeenCalledWith(
      { closedMessage: "Kept.", signUpOpen: true, tenantId: TENANT_ID },
      "en"
    );
  });

  // The server counts characters, so a message of 1000 emoji is within the
  // bound although its UTF-16 length is twice that.
  it("measures the message in characters, as the server does", async () => {
    mockUpdateTenantSignUpSettings.mockResolvedValueOnce({
      ok: true,
      settings: { closedMessage: "🌸".repeat(1000), signUpOpen: false },
    });

    const { updateTenantSignUpSettingsAction } =
      await import("./sign-up-settings-actions");

    const result = await updateTenantSignUpSettingsAction(
      null,
      textFormData({
        closed_message: "🌸".repeat(1000),
        tenant_id: TENANT_ID,
      })
    );

    expect(result?.ok).toBe(true);
  });

  it("refuses a message over the bound beside the field without saving", async () => {
    const { updateTenantSignUpSettingsAction } =
      await import("./sign-up-settings-actions");

    const result = await updateTenantSignUpSettingsAction(
      null,
      textFormData({ closed_message: "a".repeat(1001), tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      fieldErrors: {
        closed_message: "Keep the message to 1,000 characters or fewer.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantSignUpSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("shows the server's refusal of the message beside the field", async () => {
    mockUpdateTenantSignUpSettings.mockResolvedValueOnce({
      closedMessageError: "Keep the message to 1,000 characters or fewer.",
      message: "Keep the message to 1,000 characters or fewer.",
      ok: false,
    });

    const { updateTenantSignUpSettingsAction } =
      await import("./sign-up-settings-actions");

    const result = await updateTenantSignUpSettingsAction(
      null,
      textFormData({ closed_message: "Closed.", tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      fieldErrors: {
        closed_message: "Keep the message to 1,000 characters or fewer.",
      },
      message: "Keep the message to 1,000 characters or fewer.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const SITE_VERIFICATION_TENANT_ID = "018f1140-0001-7000-8000-000000000001";

const siteVerificationFormData = (
  google: string,
  bing: string,
  tenantId: string = SITE_VERIFICATION_TENANT_ID
): FormData =>
  textFormData({
    bing_site_verification: bing,
    google_site_verification: google,
    tenant_id: tenantId,
  });

describe("updateTenantSiteVerificationAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("sends only the content value of a pasted <meta> element, then revalidates the tag", async () => {
    const siteVerification = { bing: "0123ABCD", google: "abc-DEF_123" };
    mockUpdateTenantSiteVerification.mockResolvedValueOnce({
      ok: true,
      siteVerification,
    });

    const { updateTenantSiteVerificationAction } =
      await import("./site-verification-actions");

    const result = await updateTenantSiteVerificationAction(
      null,
      siteVerificationFormData(
        '<meta name="google-site-verification" content="abc-DEF_123" />',
        " 0123ABCD "
      )
    );

    expect(result).toEqual({
      message: "The verification codes were saved.",
      ok: true,
    });
    expect(mockUpdateTenantSiteVerification).toHaveBeenCalledWith(
      {
        bing: "0123ABCD",
        google: "abc-DEF_123",
        tenantId: SITE_VERIFICATION_TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${SITE_VERIFICATION_TENANT_ID}:site-verification`
    );
  });

  it("sends empty fields as clearing both codes", async () => {
    mockUpdateTenantSiteVerification.mockResolvedValueOnce({
      ok: true,
      siteVerification: { bing: "", google: "" },
    });

    const { updateTenantSiteVerificationAction } =
      await import("./site-verification-actions");

    await updateTenantSiteVerificationAction(
      null,
      siteVerificationFormData("", "  ")
    );

    expect(mockUpdateTenantSiteVerification).toHaveBeenCalledWith(
      { bing: "", google: "", tenantId: SITE_VERIFICATION_TENANT_ID },
      "en"
    );
  });

  it.each([
    [
      "a value with a space",
      "abc def",
      "",
      {
        google_site_verification:
          "Paste the whole <meta> tag, or only its content value: up to 128 letters, digits, hyphens, and underscores.",
      },
    ],
    [
      "the other service's element",
      "",
      '<meta name="google-site-verification" content="abc123" />',
      {
        bing_site_verification:
          "This is not a msvalidate.01 tag. Copy the tag this service shows.",
      },
    ],
  ])(
    "names the field holding %s without calling the API",
    async (_, google, bing, fieldErrors) => {
      const { updateTenantSiteVerificationAction } =
        await import("./site-verification-actions");

      const result = await updateTenantSiteVerificationAction(
        null,
        siteVerificationFormData(google, bing)
      );

      expect(result).toEqual({
        fieldErrors,
        message: expect.any(String),
        ok: false,
      });
      expect(mockUpdateTenantSiteVerification).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["missing", ""],
    ["not a tenant id", "not-a-tenant"],
  ])(
    "refuses a tenant id that is %s without calling the API",
    async (_, tenantId) => {
      const { updateTenantSiteVerificationAction } =
        await import("./site-verification-actions");

      await expect(
        updateTenantSiteVerificationAction(
          null,
          siteVerificationFormData("abc123", "", tenantId)
        )
      ).rejects.toThrow(NOT_A_TENANT);
      expect(mockUpdateTenantSiteVerification).not.toHaveBeenCalled();
    }
  );

  it("puts the API's refusal beside the field it refused without revalidating", async () => {
    const message =
      "Paste the whole <meta> tag, or only its content value: up to 128 letters, digits, hyphens, and underscores.";

    mockUpdateTenantSiteVerification.mockResolvedValueOnce({
      message,
      fieldErrors: { bing: message },
      ok: false,
    });

    const { updateTenantSiteVerificationAction } =
      await import("./site-verification-actions");

    const result = await updateTenantSiteVerificationAction(
      null,
      siteVerificationFormData("abc123", "0123ABCD")
    );

    expect(result).toEqual({
      message,
      fieldErrors: { bing_site_verification: message },
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const CREATOR_PAGE_TENANT_ID = "018f1080-0001-7000-8000-000000000001";

const creatorPageFormData = (
  switches: { pages?: string; sales?: string },
  tenantId: string | File = CREATOR_PAGE_TENANT_ID
): FormData => {
  const formData = new FormData();

  formData.set("tenant_id", tenantId);

  if (switches.pages !== undefined) {
    formData.set("creator_pages_enabled", switches.pages);
  }

  if (switches.sales !== undefined) {
    formData.set("creator_pages_show_sales", switches.sales);
  }

  return formData;
};

describe("updateTenantCreatorPageSettingsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("saves sales while the pages stay off, then revalidates the tag", async () => {
    mockUpdateTenantCreatorPageSettings.mockResolvedValueOnce({
      creatorPagesEnabled: false,
      creatorPagesShowSales: true,
      ok: true,
    });

    const { updateTenantCreatorPageSettingsAction } =
      await import("./creator-page-settings-actions");

    const result = await updateTenantCreatorPageSettingsAction(
      null,
      creatorPageFormData({ sales: "on" })
    );

    expect(result).toEqual({
      message: "The author page settings were saved.",
      ok: true,
    });
    expect(mockUpdateTenantCreatorPageSettings).toHaveBeenCalledWith(
      {
        creatorPagesEnabled: false,
        creatorPagesShowSales: true,
        tenantId: CREATOR_PAGE_TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${CREATOR_PAGE_TENANT_ID}:creator-page-settings`
    );
  });

  it.each([
    ["missing", ""],
    ["not a tenant id", "not-a-tenant"],
    ["a file", new File(["id"], "tenant.txt", { type: "text/plain" })],
  ])(
    "refuses a tenant id that is %s without calling the API",
    async (_, tenantId) => {
      const { updateTenantCreatorPageSettingsAction } =
        await import("./creator-page-settings-actions");

      await expect(
        updateTenantCreatorPageSettingsAction(
          null,
          creatorPageFormData({ sales: "on" }, tenantId)
        )
      ).rejects.toThrow(NOT_A_TENANT);
      expect(mockUpdateTenantCreatorPageSettings).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it("passes on the API's refusal and leaves the cache tag alone", async () => {
    mockUpdateTenantCreatorPageSettings.mockResolvedValueOnce({
      message:
        "Could not save the author page settings. Please try again later.",
      ok: false,
    });

    const { updateTenantCreatorPageSettingsAction } =
      await import("./creator-page-settings-actions");

    await expect(
      updateTenantCreatorPageSettingsAction(
        null,
        creatorPageFormData({ pages: "on", sales: "on" })
      )
    ).resolves.toEqual({
      message:
        "Could not save the author page settings. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const episodeReviewFormData = (
  required: string | undefined,
  tenantId: string = CREATOR_PAGE_TENANT_ID
): FormData => {
  const formData = new FormData();

  formData.set("tenant_id", tenantId);

  if (required !== undefined) {
    formData.set("episode_review_required", required);
  }

  return formData;
};

describe("updateTenantEpisodeReviewSettingsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each([
    ["on", "on", true],
    ["off", undefined, false],
  ])(
    "turns review %s, then clears the setting and the episodes it moves",
    async (_, value, episodeReviewRequired) => {
      mockUpdateTenantEpisodeReviewSettings.mockResolvedValueOnce({
        episodeReviewRequired,
        ok: true,
      });

      const { updateTenantEpisodeReviewSettingsAction } =
        await import("./episode-review-settings-actions");

      const result = await updateTenantEpisodeReviewSettingsAction(
        null,
        episodeReviewFormData(value)
      );

      expect(result).toEqual({
        message: "The review setting was saved.",
        ok: true,
      });
      expect(mockUpdateTenantEpisodeReviewSettings).toHaveBeenCalledWith(
        { episodeReviewRequired, tenantId: CREATOR_PAGE_TENANT_ID },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${CREATOR_PAGE_TENANT_ID}:episode-review-settings`
      );
      // Turning review on submits every scheduled episode, which the episode
      // reads and the dashboard report.
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${CREATOR_PAGE_TENANT_ID}:episodes`
      );
    }
  );

  it("reports a refusal and leaves the caches alone", async () => {
    mockUpdateTenantEpisodeReviewSettings.mockResolvedValueOnce({
      message: "Could not save the review setting. Please try again later.",
      ok: false,
    });

    const { updateTenantEpisodeReviewSettingsAction } =
      await import("./episode-review-settings-actions");

    const result = await updateTenantEpisodeReviewSettingsAction(
      null,
      episodeReviewFormData("on")
    );

    expect(result).toEqual({
      message: "Could not save the review setting. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a tenant id that is not one without calling the API", async () => {
    const { updateTenantEpisodeReviewSettingsAction } =
      await import("./episode-review-settings-actions");

    await expect(
      updateTenantEpisodeReviewSettingsAction(
        null,
        episodeReviewFormData("on", "not-a-tenant")
      )
    ).rejects.toThrow(NOT_A_TENANT);
    expect(mockUpdateTenantEpisodeReviewSettings).not.toHaveBeenCalled();
  });
});

const TAX_TENANT_ID = "018f1080-0001-7000-8000-000000000001";

const taxFormData = (
  values: Partial<
    Record<
      | "invoice_legal_name"
      | "invoice_registration_number"
      | "tax_rate"
      | "withholding_rate",
      string
    >
  >
): FormData =>
  textFormData({
    invoice_legal_name: "",
    invoice_registration_number: "",
    tax_rate: "",
    tenant_id: TAX_TENANT_ID,
    withholding_rate: "",
    ...values,
  });

describe("updateTenantEpisodeImageSettingsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each([
    ["on", { pages_shuffled: "on" }, true],
    ["off", {}, false],
  ])(
    "turns the setting %s over the revision the card was read at, then clears the tag",
    async (_, box, pagesShuffled) => {
      mockUpdateTenantEpisodeImageSettings.mockResolvedValueOnce({
        ok: true,
        settings: { pagesShuffled, revision: 4n },
      });

      const { updateTenantEpisodeImageSettingsAction } =
        await import("./episode-image-settings-actions");

      await expect(
        updateTenantEpisodeImageSettingsAction(
          null,
          textFormData({ ...box, revision: "3", tenant_id: TENANT_ID })
        )
      ).resolves.toEqual({
        message: "The page delivery setting was saved.",
        ok: true,
      });
      expect(mockUpdateTenantEpisodeImageSettings).toHaveBeenCalledWith(
        { pagesShuffled, expectedRevision: 3n, tenantId: TENANT_ID },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledExactlyOnceWith(
        `tenant:${TENANT_ID}:episode-image-settings`
      );
    }
  );

  it("refuses a form without the revision instead of saving over any", async () => {
    const { updateTenantEpisodeImageSettingsAction } =
      await import("./episode-image-settings-actions");

    const result = await updateTenantEpisodeImageSettingsAction(
      null,
      textFormData({ pages_shuffled: "on", tenant_id: TENANT_ID })
    );

    expect(result?.ok).toBe(false);
    expect(mockUpdateTenantEpisodeImageSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on the API's refusal and leaves the cache tag alone", async () => {
    const message =
      "The page delivery setting changed elsewhere while this page was open. Reload the page and try again.";

    mockUpdateTenantEpisodeImageSettings.mockResolvedValueOnce({
      message,
      ok: false,
    });

    const { updateTenantEpisodeImageSettingsAction } =
      await import("./episode-image-settings-actions");

    await expect(
      updateTenantEpisodeImageSettingsAction(
        null,
        textFormData({
          pages_shuffled: "on",
          revision: "3",
          tenant_id: TENANT_ID,
        })
      )
    ).resolves.toEqual({ message, ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updateTenantTaxSettingsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads the rates into basis points, trims the name and the number, then revalidates the tag", async () => {
    mockUpdateTenantTaxSettings.mockResolvedValueOnce({ ok: true });

    const { updateTenantTaxSettingsAction } =
      await import("./tax-settings-actions");

    const result = await updateTenantTaxSettingsAction(
      null,
      taxFormData({
        invoice_legal_name: "  Example Publishing Inc. ",
        invoice_registration_number: " T1234567890123 ",
        tax_rate: "10",
        withholding_rate: "10.21",
      })
    );

    expect(result).toEqual({
      message: "The tax and invoice settings were saved.",
      ok: true,
    });
    expect(mockUpdateTenantTaxSettings).toHaveBeenCalledWith(
      {
        invoiceLegalName: "Example Publishing Inc.",
        invoiceRegistrationNumber: "T1234567890123",
        taxRateBps: 1000,
        tenantId: TAX_TENANT_ID,
        withholdingRateBps: 1021,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TAX_TENANT_ID}:tax-settings`
    );
  });

  it("sends empty fields as no rate and no invoice details", async () => {
    mockUpdateTenantTaxSettings.mockResolvedValueOnce({ ok: true });

    const { updateTenantTaxSettingsAction } =
      await import("./tax-settings-actions");

    await updateTenantTaxSettingsAction(null, taxFormData({}));

    expect(mockUpdateTenantTaxSettings).toHaveBeenCalledWith(
      {
        invoiceLegalName: "",
        invoiceRegistrationNumber: "",
        taxRateBps: null,
        tenantId: TAX_TENANT_ID,
        withholdingRateBps: null,
      },
      "en"
    );
  });

  it.each([
    [
      "a rate of zero",
      { tax_rate: "0" },
      {
        tax_rate:
          "Enter a percentage from 0.01 to 100 with at most two decimal places, or leave it empty.",
      },
    ],
    [
      "a rate with three decimal places",
      { withholding_rate: "10.215" },
      {
        withholding_rate:
          "Enter a percentage from 0.01 to 100 with at most two decimal places, or leave it empty.",
      },
    ],
    [
      "a name of 201 characters",
      { invoice_legal_name: "a".repeat(201) },
      { invoice_legal_name: "Enter a legal name of up to 200 characters." },
    ],
    [
      "a number with a space",
      { invoice_registration_number: "T123 456" },
      {
        invoice_registration_number:
          "The registration number cannot contain spaces or line breaks.",
      },
    ],
  ])(
    "refuses %s on its field without calling the API",
    async (_, values, fieldErrors) => {
      const { updateTenantTaxSettingsAction } =
        await import("./tax-settings-actions");

      const result = await updateTenantTaxSettingsAction(
        null,
        taxFormData(values)
      );

      expect(result).toMatchObject({ fieldErrors, ok: false });
      expect(mockUpdateTenantTaxSettings).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it("shows the server's refusal on its field and keeps the cache", async () => {
    mockUpdateTenantTaxSettings.mockResolvedValueOnce({
      fieldErrors: { invoiceRegistrationNumber: "Refused." },
      message: "Refused.",
      ok: false,
    });

    const { updateTenantTaxSettingsAction } =
      await import("./tax-settings-actions");

    await expect(
      updateTenantTaxSettingsAction(
        null,
        taxFormData({ invoice_registration_number: "T1234567890123" })
      )
    ).resolves.toEqual({
      fieldErrors: { invoice_registration_number: "Refused." },
      message: "Refused.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const emailChangeFormData = (values: Record<string, string> = {}): FormData =>
  textFormData({
    current_email: "owner@example.com",
    current_password: "current-password",
    new_email: "new-owner@example.com",
    tenant_id: TENANT_ID,
    ...values,
  });

describe("requestEmailChangeAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("asks for the change with the addresses trimmed and the password as typed", async () => {
    mockRequestAdminEmailChange.mockResolvedValueOnce({ ok: true });

    const { requestEmailChangeAction } = await import("./email-change-actions");

    const result = await requestEmailChangeAction(
      null,
      emailChangeFormData({
        current_email: " owner@example.com ",
        current_password: " current-password ",
        new_email: " new-owner@example.com ",
      })
    );

    expect(result).toEqual({
      message:
        "A confirmation email was sent to both the current and the new address. Open both links to complete the change.",
      ok: true,
    });
    expect(mockRequestAdminEmailChange).toHaveBeenCalledWith(
      TENANT_ID,
      "owner@example.com",
      "new-owner@example.com",
      " current-password ",
      "en"
    );
  });

  it.each([
    ["current_email", "Enter your email address."],
    ["current_password", "Enter your password."],
    ["new_email", "Enter your email address."],
  ])("refuses a form with %s left blank", async (name, message) => {
    const { requestEmailChangeAction } = await import("./email-change-actions");

    const result = await requestEmailChangeAction(
      null,
      emailChangeFormData({ [name]: "" })
    );

    expect(result).toEqual({
      fieldErrors: { [name]: message },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockRequestAdminEmailChange).not.toHaveBeenCalled();
  });

  it("passes on the API's refusal", async () => {
    mockRequestAdminEmailChange.mockResolvedValueOnce({
      message: "The current email address or password is wrong.",
      ok: false,
    });

    const { requestEmailChangeAction } = await import("./email-change-actions");
    const result = await requestEmailChangeAction(null, emailChangeFormData());

    expect(result).toEqual({
      message: "The current email address or password is wrong.",
      ok: false,
    });
  });
});

const commentSettingsFormData = (
  values: Record<string, string> = {}
): FormData =>
  textFormData({
    auto_hide_report_threshold: "3",
    comment_mode: "approval_required",
    tenant_id: TENANT_ID,
    ...values,
  });

describe("updateTenantCommentSettingsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  // 0 turns the automatic removal off, and 1000 is the most the card offers.
  it.each([0, 3, 1000])(
    "saves the mode with a report threshold of %i and clears the settings tag",
    async (threshold) => {
      mockUpdateTenantCommentSettings.mockResolvedValueOnce({ ok: true });

      const { updateTenantCommentSettingsAction } =
        await import("./comment-settings-actions");

      const result = await updateTenantCommentSettingsAction(
        null,
        commentSettingsFormData({
          auto_hide_report_threshold: String(threshold),
        })
      );

      expect(result).toEqual({
        message: "The comment settings were saved.",
        ok: true,
      });
      expect(mockUpdateTenantCommentSettings).toHaveBeenCalledWith(
        {
          autoHideReportThreshold: threshold,
          commentMode: "approval_required",
          tenantId: TENANT_ID,
        },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:comment-settings`
      );
    }
  );

  it.each(["", "3.5", "many", "-1", "1001"])(
    'refuses "%s" as a report threshold rather than reading a number into it',
    async (threshold) => {
      const { updateTenantCommentSettingsAction } =
        await import("./comment-settings-actions");

      const result = await updateTenantCommentSettingsAction(
        null,
        commentSettingsFormData({ auto_hide_report_threshold: threshold })
      );

      expect(result).toEqual({
        fieldErrors: {
          auto_hide_report_threshold:
            "Enter a whole number between 0 and 1,000.",
        },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockUpdateTenantCommentSettings).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it("refuses a mode the card does not offer", async () => {
    const { updateTenantCommentSettingsAction } =
      await import("./comment-settings-actions");

    const result = await updateTenantCommentSettingsAction(
      null,
      commentSettingsFormData({ comment_mode: "open" })
    );

    expect(result).toEqual({
      fieldErrors: { comment_mode: "Select how comments are published." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantCommentSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on the API's refusal and leaves the cache tag alone", async () => {
    mockUpdateTenantCommentSettings.mockResolvedValueOnce({
      message: "Could not save the comment settings.",
      ok: false,
    });

    const { updateTenantCommentSettingsAction } =
      await import("./comment-settings-actions");

    const result = await updateTenantCommentSettingsAction(
      null,
      commentSettingsFormData()
    );

    expect(result).toEqual({
      message: "Could not save the comment settings.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const ageVerificationFormData = (ageVerification: string): FormData =>
  textFormData({ age_verification: ageVerification, tenant_id: TENANT_ID });

describe("updateTenantAgeVerificationAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each(["none", "r18", "r15_and_r18"])(
    "saves %s and clears the age verification tag",
    async (ageVerification) => {
      mockUpdateTenantAgeVerification.mockResolvedValueOnce({ ok: true });

      const { updateTenantAgeVerificationAction } =
        await import("./age-verification-actions");

      const result = await updateTenantAgeVerificationAction(
        null,
        ageVerificationFormData(ageVerification)
      );

      expect(result).toEqual({
        message: "The age verification was saved.",
        ok: true,
      });
      expect(mockUpdateTenantAgeVerification).toHaveBeenCalledWith(
        { ageVerification, tenantId: TENANT_ID },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:age-verification`
      );
    }
  );

  it("refuses a rule the card does not offer before calling the API", async () => {
    const { updateTenantAgeVerificationAction } =
      await import("./age-verification-actions");

    const result = await updateTenantAgeVerificationAction(
      null,
      ageVerificationFormData("r15")
    );

    expect(result).toEqual({
      message: "Select which ratings need a proven age.",
      ok: false,
    });
    expect(mockUpdateTenantAgeVerification).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on the API's refusal and leaves the cache tag alone", async () => {
    mockUpdateTenantAgeVerification.mockResolvedValueOnce({
      message: "Could not save the age verification.",
      ok: false,
    });

    const { updateTenantAgeVerificationAction } =
      await import("./age-verification-actions");

    const result = await updateTenantAgeVerificationAction(
      null,
      ageVerificationFormData("r18")
    );

    expect(result).toEqual({
      message: "Could not save the age verification.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe.each([
  ["a malformed tenant ID", "not-a-tenant"],
  ["a tenant ID posted as a file", new File([TENANT_ID], "tenant.txt")],
])("%s", (_case, tenantId) => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each([
    [
      "updateSiteSettingsAction",
      mockUpdateTenantSiteSettings,
      siteSettingsFormData(),
    ],
    [
      "updateTenantTimezoneAction",
      mockUpdateTenantTimezone,
      textFormData({ timezone: "UTC" }),
    ],
    [
      "updateTenantLocalesAction",
      mockUpdateTenantLocales,
      localesFormData({ defaultLocale: "en", supportedLocales: ["en"] }),
    ],
    [
      "updateTenantCommentSettingsAction",
      mockUpdateTenantCommentSettings,
      textFormData({
        auto_hide_report_threshold: "3",
        comment_mode: "immediate",
      }),
    ],
    [
      "updateTenantAgeVerificationAction",
      mockUpdateTenantAgeVerification,
      textFormData({ age_verification: "r18" }),
    ],
    [
      "updateTenantLegalPagesAction",
      mockUpdateTenantLegalPages,
      textFormData({ privacy_page_id: "", terms_page_id: "" }),
    ],
    [
      "requestEmailChangeAction",
      mockRequestAdminEmailChange,
      emailChangeFormData(),
    ],
  ] as const)(
    "is refused by %s before anything is sent",
    async (name, write, formData) => {
      const actions = await importActions();

      formData.set("tenant_id", tenantId);

      await expect(actions[name](null, formData)).rejects.toThrow(NOT_A_TENANT);
      expect(write).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});

const expectNothingSent = () => {
  for (const write of [
    mockUpdateTenantSiteSettings,
    mockUpdateTenantTimezone,
    mockUpdateTenantLocales,
    mockUpdateTenantCommentSettings,
    mockUpdateTenantEpisodeReviewSettings,
    mockUpdateTenantEpisodeImageSettings,
    mockUpdateTenantCreatorPageSettings,
    mockUpdateTenantAgeVerification,
    mockUpdateTenantLegalPages,
    mockUpdateTenantEmailRejectionSettings,
    mockUpdateTenantCrawlerSettings,
    mockUpdateTenantSiteVerification,
    mockUpdateTenantSignUpSettings,
    mockUpdateTenantTaxSettings,
    mockRequestAdminEmailChange,
    mockForgetTenantRouting,
  ]) {
    expect(write).not.toHaveBeenCalled();
  }

  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const writes = [
    [
      "updateSiteSettingsAction",
      async (actions: Actions) =>
        await actions.updateSiteSettingsAction(
          null,
          textFormData({
            copyright_text: "Copyright 2026 Acme Inc.",
            site_description: "A description",
            site_tagline: "A tagline",
            tenant_id: TENANT_ID,
          })
        ),
    ],
    [
      "updateTenantTimezoneAction",
      async (actions: Actions) =>
        await actions.updateTenantTimezoneAction(
          null,
          textFormData({
            tenant_id: TENANT_ID,
            timezone: "America/Los_Angeles",
          })
        ),
    ],
    [
      "updateTenantLocalesAction",
      async (actions: Actions) =>
        await actions.updateTenantLocalesAction(
          null,
          localesFormData({
            defaultLocale: "en",
            supportedLocales: ["ja", "en"],
            tenantId: TENANT_ID,
          })
        ),
    ],
    [
      "updateTenantCommentSettingsAction",
      async (actions: Actions) =>
        await actions.updateTenantCommentSettingsAction(
          null,
          textFormData({
            auto_hide_report_threshold: "3",
            comment_mode: "immediate",
            tenant_id: TENANT_ID,
          })
        ),
    ],
    [
      "updateTenantEpisodeReviewSettingsAction",
      async (actions: Actions) =>
        await actions.updateTenantEpisodeReviewSettingsAction(
          null,
          episodeReviewFormData("on")
        ),
    ],
    [
      "updateTenantEpisodeImageSettingsAction",
      async (actions: Actions) =>
        await actions.updateTenantEpisodeImageSettingsAction(
          null,
          textFormData({
            pages_shuffled: "on",
            revision: "3",
            tenant_id: TENANT_ID,
          })
        ),
    ],
    [
      "updateTenantCreatorPageSettingsAction",
      async (actions: Actions) =>
        await actions.updateTenantCreatorPageSettingsAction(
          null,
          creatorPageFormData({ sales: "on" })
        ),
    ],
    [
      "updateTenantAgeVerificationAction",
      async (actions: Actions) =>
        await actions.updateTenantAgeVerificationAction(
          null,
          textFormData({ age_verification: "r18", tenant_id: TENANT_ID })
        ),
    ],
    [
      "updateTenantLegalPagesAction",
      async (actions: Actions) =>
        await actions.updateTenantLegalPagesAction(
          null,
          textFormData({
            privacy_page_id: "",
            tenant_id: TENANT_ID,
            terms_page_id: "0194d3c6-6c3e-7a4a-8d2e-2f6a1b0c9d01",
          })
        ),
    ],
    [
      "updateTenantEmailRejectionAction",
      async (actions: Actions) =>
        await actions.updateTenantEmailRejectionAction(
          null,
          emailRejectionFormData(["refused.example"], "on")
        ),
    ],
    [
      "updateTenantCrawlerSettingsAction",
      async (actions: Actions) =>
        await actions.updateTenantCrawlerSettingsAction(
          null,
          crawlerFormData(["GPTBot"], ["/drafts"])
        ),
    ],
    [
      "updateTenantSiteVerificationAction",
      async (actions: Actions) =>
        await actions.updateTenantSiteVerificationAction(
          null,
          siteVerificationFormData("abc-DEF_123", "0123ABCD")
        ),
    ],
    [
      "updateTenantSignUpSettingsAction",
      async (actions: Actions) =>
        await actions.updateTenantSignUpSettingsAction(
          null,
          textFormData({
            closed_message: "We open again in spring.",
            tenant_id: TENANT_ID,
          })
        ),
    ],
    [
      "updateTenantTaxSettingsAction",
      async (actions: Actions) =>
        await actions.updateTenantTaxSettingsAction(
          null,
          taxFormData({ tax_rate: "10", withholding_rate: "10.21" })
        ),
    ],
    [
      "requestEmailChangeAction",
      async (actions: Actions) =>
        await actions.requestEmailChangeAction(
          null,
          textFormData({
            current_email: "owner@example.com",
            current_password: "current-password",
            new_email: "new-owner@example.com",
            tenant_id: TENANT_ID,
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

      await expect(run(await importActions())).rejects.toThrow(
        "cross-origin request"
      );

      expectNothingSent();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken);

      await expectSignInRedirect(run(await importActions()));

      expectNothingSent();
    }
  );
});
