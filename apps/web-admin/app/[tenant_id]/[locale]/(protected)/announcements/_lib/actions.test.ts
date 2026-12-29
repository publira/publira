import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

/** The moment every test in this file runs at. */
const NOW = "2026-03-01T00:00:00Z";

const {
  mockAssertSameOrigin,
  mockCountAnnouncementAudience,
  mockCreateAnnouncement,
  mockDeleteAnnouncement,
  mockGetAccessToken,
  mockReadTenantTimeZone,
  mockRedirect,
  mockUnpinAnnouncement,
  mockUpdateAnnouncement,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCountAnnouncementAudience: vi.fn(),
  mockCreateAnnouncement: vi.fn(),
  mockDeleteAnnouncement: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockReadTenantTimeZone: vi.fn(),
  mockRedirect: vi.fn(),
  mockUnpinAnnouncement: vi.fn(),
  mockUpdateAnnouncement: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/messages", async () => {
  const { bindMessages } = await import("@publira/i18n");
  const { sharedCatalog } = await import("@publira/i18n/catalog");

  return {
    getMessagesFor: () =>
      Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
  };
});

vi.mock("#lib/announcement", () => ({
  announcementsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:console-announcements`,
  countAnnouncementAudience: mockCountAnnouncementAudience,
  createAnnouncement: mockCreateAnnouncement,
  deleteAnnouncement: mockDeleteAnnouncement,
  unpinAnnouncement: mockUnpinAnnouncement,
  updateAnnouncement: mockUpdateAnnouncement,
}));

vi.mock("#lib/locale", () => ({ getAdminLocale: () => Promise.resolve("en") }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/tenant-timezone", () => ({
  readTenantTimeZone: mockReadTenantTimeZone,
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

/** One tab's fields, in the order the form posts them. */
interface Tab {
  locale: string;
  title: string;
  body: string;
}

const announcementFormData = (tabs: readonly Tab[]): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("link_url", "");

  for (const { body, locale, title } of tabs) {
    formData.append("translation_locale", locale);
    formData.append("title", title);
    formData.append("body", body);
  }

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
  mockReadTenantTimeZone.mockResolvedValue("UTC");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createAnnouncementAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockCreateAnnouncement.mockResolvedValue({ ok: true });
  });

  it("sends every language written in once, and leaves out a tab left empty", async () => {
    const { createAnnouncementAction } = await import("./actions");
    await createAnnouncementAction(
      null,
      announcementFormData([
        { body: " Down from 22:00. ", locale: "", title: " Maintenance " },
        { body: "", locale: "ko", title: "" },
        { body: "Japanese body", locale: "ja", title: "Japanese title" },
      ])
    );

    expect(mockCreateAnnouncement).toHaveBeenCalledTimes(1);
    expect(mockCreateAnnouncement).toHaveBeenCalledWith(
      {
        audience: null,
        deliverAt: "",
        delivery: "preferred",
        linkUrl: "",
        pinned: false,
        pinnedUntil: "",
        tenantId: TENANT_ID,
        translations: [
          { body: "Down from 22:00.", locale: "", title: "Maintenance" },
          { body: "Japanese body", locale: "ja", title: "Japanese title" },
        ],
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-announcements`
    );
    expect(mockRedirect).toHaveBeenCalledWith("/announcements?delivered=1");
  });

  it("sends an announcement to everyone when the checkbox is on", async () => {
    const formData = announcementFormData([
      { body: "The terms change on July 1.", locale: "", title: "New terms" },
    ]);

    formData.set("delivery", "everyone");

    const { createAnnouncementAction } = await import("./actions");
    await createAnnouncementAction(null, formData);

    expect(mockCreateAnnouncement).toHaveBeenCalledWith(
      expect.objectContaining({ delivery: "everyone" }),
      "en"
    );
  });

  it("refuses an announcement whose default language has no title, even with another language written", async () => {
    const { createAnnouncementAction } = await import("./actions");

    const state = await createAnnouncementAction(
      null,
      announcementFormData([
        { body: "Down from 22:00.", locale: "", title: "  " },
        { body: "Japanese body", locale: "ja", title: "Japanese title" },
      ])
    );

    expect(state).toEqual({
      fieldErrors: { title: "The title is required." },
      message: "The title is required.",
      ok: false,
    });
    expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  });

  it("refuses an announcement whose default language has no body", async () => {
    const { createAnnouncementAction } = await import("./actions");

    const state = await createAnnouncementAction(
      null,
      announcementFormData([{ body: "", locale: "", title: "Maintenance" }])
    );

    expect(state).toEqual({
      fieldErrors: { body: "The body is required." },
      message: "The body is required.",
      ok: false,
    });
    expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a title",
      "title",
      { body: "Down from 22:00.", locale: "", title: "t".repeat(121) },
      "The title must be 120 characters or fewer.",
    ],
    [
      "a body",
      "body",
      { body: "b".repeat(2001), locale: "", title: "Maintenance" },
      "The body must be 2,000 characters or fewer.",
    ],
  ])(
    "refuses %s one character over its limit as too long, not as missing",
    async (_label, field, tab, message) => {
      const { createAnnouncementAction } = await import("./actions");

      const state = await createAnnouncementAction(
        null,
        announcementFormData([tab])
      );

      expect(state).toEqual({
        message,
        fieldErrors: { [field]: message },
        ok: false,
      });
      expect(mockCreateAnnouncement).not.toHaveBeenCalled();
    }
  );

  it("refuses a language with a title and no body, naming the language", async () => {
    const { createAnnouncementAction } = await import("./actions");

    const state = await createAnnouncementAction(
      null,
      announcementFormData([
        { body: "Down from 22:00.", locale: "", title: "Maintenance" },
        { body: "", locale: "ja", title: "Japanese title" },
      ])
    );

    expect(state).toEqual({
      fieldErrors: {
        "body.ja":
          "Enter both a title and a body in 日本語, or leave both empty.",
      },
      message: "Enter both a title and a body in 日本語, or leave both empty.",
      ok: false,
    });
    expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  });

  it.each([
    ["two leading slashes", "//evil.example"],
    ["a backslash after the slash", "/\\evil.example"],
    ["a tab between the slashes", "/\t/evil.example"],
    ["a URL with no host", "https://"],
  ])(
    "refuses a link that is neither a path on the site nor an http(s) URL (%s)",
    async (_label, linkUrl) => {
      const formData = announcementFormData([
        { body: "Down from 22:00.", locale: "", title: "Maintenance" },
      ]);

      formData.set("link_url", linkUrl);

      const { createAnnouncementAction } = await import("./actions");
      const state = await createAnnouncementAction(null, formData);

      expect(state).toEqual({
        fieldErrors: { link_url: "The link must start with / or http(s)://." },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockCreateAnnouncement).not.toHaveBeenCalled();
    }
  );

  it("refuses a language this build serves no catalog for", async () => {
    const { createAnnouncementAction } = await import("./actions");

    const state = await createAnnouncementAction(
      null,
      announcementFormData([
        { body: "Down from 22:00.", locale: "", title: "Maintenance" },
        { body: "Body", locale: "xx", title: "Title" },
      ])
    );

    expect(state).toEqual({
      fieldErrors: { "title.xx": "Choose a supported language." },
      message: "Choose a supported language.",
      ok: false,
    });
    expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  });

  it("keeps the form and says why when the API refuses the announcement", async () => {
    mockCreateAnnouncement.mockResolvedValue({
      message: "Could not deliver the announcement. Please try again later.",
      ok: false,
    });

    const { createAnnouncementAction } = await import("./actions");

    const state = await createAnnouncementAction(
      null,
      announcementFormData([
        { body: "Down from 22:00.", locale: "", title: "Maintenance" },
      ])
    );

    expect(state).toEqual({
      message: "Could not deliver the announcement. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

/** A form addressed to readers by conditions, each row's type and inputs as posted. */
const targetedFormData = (
  conditions: readonly [type: string, fields?: Record<string, string>][]
): FormData => {
  const formData = announcementFormData([
    { body: "New chapter today.", locale: "", title: "For followers" },
  ]);

  formData.set("audience", "targeted");

  for (const [type, fields = {}] of conditions) {
    formData.append("audience_condition", type);

    for (const [name, value] of Object.entries(fields)) {
      formData.set(name, value);
    }
  }

  return formData;
};

describe("createAnnouncementAction with an audience and a delivery time", () => {
  beforeEach(() => {
    vi.resetModules();
    mockCreateAnnouncement.mockResolvedValue({ ok: true });
  });

  it("sends every condition in the order the rows are on the form", async () => {
    const { createAnnouncementAction } = await import("./actions");

    await createAnnouncementAction(
      null,
      targetedFormData([
        [
          "follows_series",
          {
            audience_follows_series_series:
              " 018f0f90-0001-7000-8000-0000000005e1 ",
          },
        ],
        ["locale", { audience_locale_locale: "ja" }],
        [
          "subscription",
          {
            audience_subscription_plan: "",
            audience_subscription_state: "ended",
          },
        ],
        ["last_read_days_ago", { audience_last_read_days_ago_days: "30" }],
        ["never_purchased"],
      ])
    );

    expect(mockCreateAnnouncement).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: [
          {
            seriesId: "018f0f90-0001-7000-8000-0000000005e1",
            type: "follows_series",
          },
          { locale: "ja", type: "locale" },
          {
            planId: "",
            state: "ended",
            type: "subscription",
          },
          { days: 30, type: "last_read_days_ago" },
          { type: "never_purchased" },
        ],
      }),
      "en"
    );
  });

  it("sends no audience when everyone is chosen, whatever rows were posted", async () => {
    const formData = targetedFormData([["never_purchased"]]);
    formData.set("audience", "everyone");

    const { createAnnouncementAction } = await import("./actions");
    await createAnnouncementAction(null, formData);

    expect(mockCreateAnnouncement).toHaveBeenCalledWith(
      expect.objectContaining({ audience: null }),
      "en"
    );
  });

  it.each([
    ["0", "last_read_days_ago"],
    ["3651", "signed_up_within_days"],
    ["1.5", "last_read_days_ago"],
    ["0x10", "last_read_days_ago"],
    ["1e2", "signed_up_within_days"],
  ])("refuses a day count of %s next to its condition", async (days, type) => {
    const { createAnnouncementAction } = await import("./actions");

    const state = await createAnnouncementAction(
      null,
      targetedFormData([[type, { [`audience_${type}_days`]: days }]])
    );

    expect(state).toEqual({
      fieldErrors: {
        [`audience.${type}`]: "Enter a number of days from 1 to 3650.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  });

  it("refuses a condition named twice", async () => {
    const { createAnnouncementAction } = await import("./actions");

    const state = await createAnnouncementAction(
      null,
      targetedFormData([["never_purchased"], ["never_purchased"]])
    );

    expect(state).toEqual({
      fieldErrors: { audience: "Each condition can be used only once." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  });

  it.each([
    ["names no series", {}],
    [
      "names a series by something other than its id",
      { audience_bought_series_episode_series: "SeedSERSAAA1" },
    ],
  ])("refuses a series condition that %s", async (_label, fields) => {
    const { createAnnouncementAction } = await import("./actions");

    const state = await createAnnouncementAction(
      null,
      targetedFormData([["bought_series_episode", fields]])
    );

    expect(state).toMatchObject({
      fieldErrors: { "audience.bought_series_episode": "Choose a series." },
      ok: false,
    });
    expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  });

  it("refuses a targeted audience with no condition", async () => {
    const { createAnnouncementAction } = await import("./actions");

    const state = await createAnnouncementAction(null, targetedFormData([]));

    expect(state).toMatchObject({
      fieldErrors: {
        audience:
          "Add at least one condition, or address the announcement to everyone.",
      },
      ok: false,
    });
  });

  it("refuses a targeted announcement sent to everyone or shown as a banner", async () => {
    const { createAnnouncementAction } = await import("./actions");
    const formData = targetedFormData([["has_mobile_push_device"]]);
    formData.set("pinned", "on");

    const state = await createAnnouncementAction(null, formData);

    expect(state).toMatchObject({
      fieldErrors: {
        audience:
          "An announcement with conditions cannot be sent to everyone or shown as a site banner.",
      },
      ok: false,
    });
    expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  });

  it("sends the time the announcement goes out at, and says it was scheduled", async () => {
    const deliverAt = "2026-03-02T00:00:00Z";

    const formData = announcementFormData([
      { body: "Down from 22:00.", locale: "", title: "Maintenance" },
    ]);

    formData.set("deliver_at", deliverAt);

    const { createAnnouncementAction } = await import("./actions");
    await createAnnouncementAction(null, formData);

    expect(mockCreateAnnouncement).toHaveBeenCalledWith(
      expect.objectContaining({ deliverAt }),
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith("/announcements?scheduled=1");
  });

  it("reads the delivery and banner end wall clocks in the tenant time zone", async () => {
    mockReadTenantTimeZone.mockResolvedValue("America/Los_Angeles");

    const formData = announcementFormData([
      { body: "Down from 22:00.", locale: "", title: "Maintenance" },
    ]);

    // Zone-less wall clocks, as posted by <input type="datetime-local">, on
    // either side of the switch to daylight saving time.
    formData.set("deliver_at", "2026-03-07T10:00");
    formData.set("pinned", "on");
    formData.set("pinned_until", "2026-03-08T10:00");

    const { createAnnouncementAction } = await import("./actions");
    await createAnnouncementAction(null, formData);

    expect(mockCreateAnnouncement).toHaveBeenCalledWith(
      expect.objectContaining({
        // PST (UTC-8)
        deliverAt: "2026-03-07T18:00:00Z",
        // PDT (UTC-7)
        pinnedUntil: "2026-03-08T17:00:00Z",
      }),
      "en"
    );
    expect(mockReadTenantTimeZone).toHaveBeenCalledWith(TENANT_ID);
  });

  it("refuses a delivery time that is not ahead next to the field", async () => {
    const formData = announcementFormData([
      { body: "Down from 22:00.", locale: "", title: "Maintenance" },
    ]);

    formData.set("deliver_at", NOW);

    const { createAnnouncementAction } = await import("./actions");
    const state = await createAnnouncementAction(null, formData);

    expect(state).toEqual({
      fieldErrors: {
        deliver_at: "The announcement has to go out at a time in the future.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  });

  it("refuses a banner that stops before the announcement goes out", async () => {
    const formData = announcementFormData([
      { body: "Down from 22:00.", locale: "", title: "Maintenance" },
    ]);

    formData.set("deliver_at", "2026-03-03T00:00:00Z");
    formData.set("pinned", "on");
    formData.set("pinned_until", "2026-03-02T00:00:00Z");

    const { createAnnouncementAction } = await import("./actions");
    const state = await createAnnouncementAction(null, formData);

    expect(state).toEqual({
      fieldErrors: {
        pinned_until: "The banner has to stop after the announcement goes out.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  });

  it("refuses a delivery time it cannot read next to the field", async () => {
    const formData = announcementFormData([
      { body: "Down from 22:00.", locale: "", title: "Maintenance" },
    ]);

    formData.set("deliver_at", "not-a-time");

    const { createAnnouncementAction } = await import("./actions");
    const state = await createAnnouncementAction(null, formData);

    expect(state).toEqual({
      fieldErrors: {
        deliver_at:
          "Enter a valid date and time to deliver the announcement at.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  });

  it.each([
    [
      "it cannot read",
      "not-a-time",
      "Enter a valid date and time for when the banner stops.",
    ],
    [
      "in the past, when the announcement goes out now",
      "2026-02-28T00:00:00Z",
      "The banner has to stop at a time in the future.",
    ],
  ])(
    "refuses a banner end %s next to the field",
    async (_label, pinnedUntil, message) => {
      const formData = announcementFormData([
        { body: "Down from 22:00.", locale: "", title: "Maintenance" },
      ]);

      formData.set("pinned", "on");
      formData.set("pinned_until", pinnedUntil);

      const { createAnnouncementAction } = await import("./actions");
      const state = await createAnnouncementAction(null, formData);

      expect(state).toEqual({
        fieldErrors: { pinned_until: message },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockCreateAnnouncement).not.toHaveBeenCalled();
    }
  );
});

describe("updateAnnouncementAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockUpdateAnnouncement.mockResolvedValue({ ok: true });
  });

  it("saves the announcement it was opened for and goes back to the list, which says it went out", async () => {
    const formData = announcementFormData([
      { body: "Down from 22:00.", locale: "", title: "Maintenance" },
    ]);

    formData.set("announcement_id", "018f0f90-0001-7000-8000-000000000101");

    const { updateAnnouncementAction } = await import("./actions");
    await updateAnnouncementAction(null, formData);

    expect(mockUpdateAnnouncement).toHaveBeenCalledWith(
      expect.objectContaining({
        announcementId: "018f0f90-0001-7000-8000-000000000101",
        deliverAt: "",
        tenantId: TENANT_ID,
      }),
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-announcements`
    );
    expect(mockRedirect).toHaveBeenCalledWith("/announcements?delivered=1");
  });

  it("goes back to the list, which says it was saved, when the announcement stays scheduled", async () => {
    const formData = announcementFormData([
      { body: "Down from 22:00.", locale: "", title: "Maintenance" },
    ]);

    formData.set("announcement_id", "018f0f90-0001-7000-8000-000000000101");
    formData.set("deliver_at", "2026-03-02T00:00:00Z");

    const { updateAnnouncementAction } = await import("./actions");
    await updateAnnouncementAction(null, formData);

    expect(mockRedirect).toHaveBeenCalledWith("/announcements?updated=1");
  });

  it("reads the delivery and banner end wall clocks in the tenant time zone", async () => {
    mockReadTenantTimeZone.mockResolvedValue("America/Los_Angeles");

    const formData = announcementFormData([
      { body: "Down from 22:00.", locale: "", title: "Maintenance" },
    ]);

    formData.set("announcement_id", "018f0f90-0001-7000-8000-000000000101");
    formData.set("deliver_at", "2026-03-07T10:00");
    formData.set("pinned", "on");
    formData.set("pinned_until", "2026-03-08T10:00");

    const { updateAnnouncementAction } = await import("./actions");
    await updateAnnouncementAction(null, formData);

    expect(mockUpdateAnnouncement).toHaveBeenCalledWith(
      expect.objectContaining({
        // PST (UTC-8)
        deliverAt: "2026-03-07T18:00:00Z",
        // PDT (UTC-7)
        pinnedUntil: "2026-03-08T17:00:00Z",
      }),
      "en"
    );
    expect(mockReadTenantTimeZone).toHaveBeenCalledWith(TENANT_ID);
  });

  it.each([
    ["names no announcement", undefined],
    ["names an announcement by something other than its id", "not-an-id"],
  ])("refuses a save that %s", async (_label, announcementId) => {
    const formData = announcementFormData([
      { body: "Down from 22:00.", locale: "", title: "Maintenance" },
    ]);

    if (announcementId !== undefined) {
      formData.set("announcement_id", announcementId);
    }

    const { updateAnnouncementAction } = await import("./actions");
    const state = await updateAnnouncementAction(null, formData);

    expect(state).toEqual({
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateAnnouncement).not.toHaveBeenCalled();
  });

  it("keeps the form and says why when the API refuses the save", async () => {
    mockUpdateAnnouncement.mockResolvedValue({
      message: "The announcement has already gone out.",
      ok: false,
    });

    const formData = announcementFormData([
      { body: "Down from 22:00.", locale: "", title: "Maintenance" },
    ]);

    formData.set("announcement_id", "018f0f90-0001-7000-8000-000000000101");

    const { updateAnnouncementAction } = await import("./actions");
    const state = await updateAnnouncementAction(null, formData);

    expect(state).toEqual({
      message: "The announcement has already gone out.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("deleteAnnouncementAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockDeleteAnnouncement.mockResolvedValue({ ok: true });
  });

  it("deletes the announcement and goes back to the list, which says it was deleted", async () => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("announcement_id", "018f0f90-0001-7000-8000-000000000101");

    const { deleteAnnouncementAction } = await import("./actions");
    await deleteAnnouncementAction(null, formData);

    expect(mockDeleteAnnouncement).toHaveBeenCalledWith(
      {
        announcementId: "018f0f90-0001-7000-8000-000000000101",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-announcements`
    );
    expect(mockRedirect).toHaveBeenCalledWith("/announcements?deleted=1");
  });

  it("says why when the API refuses it, and leaves the cache tag alone", async () => {
    mockDeleteAnnouncement.mockResolvedValue({
      message:
        "The announcement has already gone out, so it can no longer be changed or deleted.",
      ok: false,
    });

    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("announcement_id", "018f0f90-0001-7000-8000-000000000101");

    const { deleteAnnouncementAction } = await import("./actions");
    const state = await deleteAnnouncementAction(null, formData);

    expect(state).toEqual({
      message:
        "The announcement has already gone out, so it can no longer be changed or deleted.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

/** The fields a row's "Stop showing" control posts. */
const unpinFormData = () => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("announcement_id", "018f0f90-0001-7000-8000-000000000101");

  return formData;
};

describe("unpinAnnouncementAction", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("takes the banner down and says so, staying on the list", async () => {
    mockUnpinAnnouncement.mockResolvedValue({ ok: true });

    const { unpinAnnouncementAction } = await import("./actions");
    const state = await unpinAnnouncementAction(null, unpinFormData());

    expect(mockUnpinAnnouncement).toHaveBeenCalledWith(
      {
        announcementId: "018f0f90-0001-7000-8000-000000000101",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-announcements`
    );
    expect(state).toEqual({ message: "The banner was taken down.", ok: true });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("says why when the API refuses it, and leaves the cache tag alone", async () => {
    mockUnpinAnnouncement.mockResolvedValue({
      message: "Could not take the banner down. Please try again later.",
      ok: false,
    });

    const { unpinAnnouncementAction } = await import("./actions");
    const state = await unpinAnnouncementAction(null, unpinFormData());

    expect(state).toEqual({
      message: "Could not take the banner down. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("a row's control that names an announcement by something other than its id", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it.each([
    ["deleteAnnouncementAction", mockDeleteAnnouncement],
    ["unpinAnnouncementAction", mockUnpinAnnouncement],
  ] as const)("%s is refused before any request", async (name, request) => {
    const formData = unpinFormData();
    formData.set("announcement_id", "not-an-id");

    const actions = await import("./actions");

    await expect(actions[name](null, formData)).resolves.toEqual({
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("countAnnouncementAudienceAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockCountAnnouncementAudience.mockResolvedValue({
      ok: true,
      readerCount: 4,
    });
  });

  it("counts conditions the form's own schema takes", async () => {
    const { countAnnouncementAudienceAction } = await import("./actions");

    const result = await countAnnouncementAudienceAction({
      conditions: [
        {
          seriesId: "018f0f90-0001-7000-8000-0000000005e1",
          type: "follows_series",
        },
        { days: "7", type: "signed_up_within_days" },
      ],
      tenantId: TENANT_ID,
    });

    expect(result).toEqual({ ok: true, readerCount: 4 });
    expect(mockCountAnnouncementAudience).toHaveBeenCalledWith({
      audience: [
        {
          seriesId: "018f0f90-0001-7000-8000-0000000005e1",
          type: "follows_series",
        },
        { days: 7, type: "signed_up_within_days" },
      ],
      tenantId: TENANT_ID,
    });
  });

  it.each([
    [
      "a duplicate condition",
      [
        { locale: "en", type: "locale" },
        { locale: "ja", type: "locale" },
      ],
    ],
    ["a day count of 0", [{ days: "0", type: "last_read_days_ago" }]],
    ["no condition", []],
    ["something that is not a list", "never_purchased"],
  ])("counts nothing for %s", async (_label, conditions) => {
    const { countAnnouncementAudienceAction } = await import("./actions");

    await expect(
      countAnnouncementAudienceAction({ conditions, tenantId: TENANT_ID })
    ).resolves.toEqual({ ok: false });
    expect(mockCountAnnouncementAudience).not.toHaveBeenCalled();
  });
});

const expectNothingSent = () => {
  expect(mockCreateAnnouncement).not.toHaveBeenCalled();
  expect(mockUpdateAnnouncement).not.toHaveBeenCalled();
  expect(mockDeleteAnnouncement).not.toHaveBeenCalled();
  expect(mockUnpinAnnouncement).not.toHaveBeenCalled();
  expect(mockCountAnnouncementAudience).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  const writes = [
    [
      "createAnnouncementAction",
      async (actions: typeof import("./actions")) =>
        await actions.createAnnouncementAction(
          null,
          announcementFormData([{ body: "Body", locale: "", title: "Title" }])
        ),
    ],
    [
      "updateAnnouncementAction",
      async (actions: typeof import("./actions")) => {
        const formData = announcementFormData([
          { body: "Body", locale: "", title: "Title" },
        ]);

        formData.set("announcement_id", "018f0f90-0001-7000-8000-000000000101");

        return await actions.updateAnnouncementAction(null, formData);
      },
    ],
    [
      "deleteAnnouncementAction",
      async (actions: typeof import("./actions")) =>
        await actions.deleteAnnouncementAction(null, unpinFormData()),
    ],
    [
      "unpinAnnouncementAction",
      async (actions: typeof import("./actions")) =>
        await actions.unpinAnnouncementAction(null, unpinFormData()),
    ],
    [
      "countAnnouncementAudienceAction",
      async (actions: typeof import("./actions")) =>
        await actions.countAnnouncementAudienceAction({
          conditions: [{ locale: "en", type: "locale" }],
          tenantId: TENANT_ID,
        }),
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
