import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as AuthSessionModule from "#lib/auth-session";
import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockCreatePage,
  mockCreatePageTranslation,
  mockCreatePageVersion,
  mockDeletePage,
  mockDeletePageTranslation,
  mockFindTenantLocales,
  mockGetAccessToken,
  mockGetAdminLocale,
  mockGetPage,
  mockGetPageVersion,
  mockListPageTranslations,
  mockPublishPageVersion,
  mockRedirect,
  mockRollbackPageVersion,
  mockUnpublishPage,
  mockUpdatePage,
  mockUpdateTag,
  mockVerifyAdminSession,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreatePage: vi.fn(),
  mockCreatePageTranslation: vi.fn(),
  mockCreatePageVersion: vi.fn(),
  mockDeletePage: vi.fn(),
  mockDeletePageTranslation: vi.fn(),
  mockFindTenantLocales: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockGetPage: vi.fn(),
  mockGetAdminLocale: vi.fn(() => Promise.resolve("en")),
  mockGetPageVersion: vi.fn(),
  mockListPageTranslations: vi.fn(),
  mockPublishPageVersion: vi.fn(),
  mockRedirect: vi.fn(),
  mockRollbackPageVersion: vi.fn(),
  mockUnpublishPage: vi.fn(),
  mockUpdatePage: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("#lib/locale", () => ({ getAdminLocale: mockGetAdminLocale }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthSessionModule>()),
  verifyAdminSession: mockVerifyAdminSession,
}));

vi.mock("#lib/page", () => ({
  createPage: mockCreatePage,
  createPageTranslation: mockCreatePageTranslation,
  createPageVersion: mockCreatePageVersion,
  deletePage: mockDeletePage,
  deletePageTranslation: mockDeletePageTranslation,
  getPageForTenant: mockGetPage,
  getPageVersion: mockGetPageVersion,
  listPageTranslationsForTenant: mockListPageTranslations,
  pageCacheTag: (tenantId: string, pageId: string) =>
    `tenant:${tenantId}:console-pages:${pageId}`,
  pagesCacheTag: (tenantId: string) => `tenant:${tenantId}:console-pages`,
  publishPageVersion: mockPublishPageVersion,
  rollbackPageVersion: mockRollbackPageVersion,
  unpublishPage: mockUnpublishPage,
  updatePage: mockUpdatePage,
}));

vi.mock("#lib/tenant-locales", () => ({
  findTenantLocales: mockFindTenantLocales,
}));

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";
const PAGE_ID = "018f0e6a-9000-7000-8000-000000000001";
const VERSION_ID = "018f0e6a-9100-7000-8000-000000000001";
const NEXT_VERSION_ID = "018f0e6a-9100-7000-8000-000000000002";

const saveForm = (values: {
  contentMarkdown: string;
  displayInFooter?: boolean;
  initialContentMarkdown: string;
  initialDisplayInFooter?: boolean;
  initialTitle: string;
  title: string;
}): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);
  data.set("page_id", PAGE_ID);
  data.set("title", values.title);
  data.set("initial_title", values.initialTitle);
  data.set("content_markdown", values.contentMarkdown);
  data.set("initial_content_markdown", values.initialContentMarkdown);

  // An unchecked box posts nothing.
  if (values.displayInFooter) {
    data.set("display_in_footer", "on");
  }

  data.set(
    "initial_display_in_footer",
    values.initialDisplayInFooter ? "1" : "0"
  );

  return data;
};

const unchanged = {
  contentMarkdown: "# Privacy\n",
  initialContentMarkdown: "# Privacy\n",
  initialTitle: "Privacy policy",
  title: "Privacy policy",
};

const savePage = async (formData: FormData) => {
  const { savePageAction } = await import("./actions");

  return await savePageAction(null, formData);
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("savePageAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockUpdatePage.mockResolvedValue({ ok: true, page: { id: PAGE_ID } });
    mockCreatePageVersion.mockResolvedValue({
      ok: true,
      version: { id: NEXT_VERSION_ID },
    });
  });

  it("writes the title without adding a version when only the title changed", async () => {
    await savePage(saveForm({ ...unchanged, title: "Privacy notice" }));

    expect(mockUpdatePage).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: PAGE_ID,
        tenantId: TENANT_ID,
        title: "Privacy notice",
      }),
      "en"
    );
    expect(mockCreatePageVersion).not.toHaveBeenCalled();
    expect(mockRedirect).toHaveBeenCalledWith(`/pages/${PAGE_ID}?saved=1`);
  });

  it("adds a version without updating the page when only the body changed", async () => {
    await savePage(
      saveForm({ ...unchanged, contentMarkdown: "# Privacy\n\nRevised.\n" })
    );

    expect(mockUpdatePage).not.toHaveBeenCalled();
    expect(mockCreatePageVersion).toHaveBeenCalledWith(
      {
        contentMarkdown: "# Privacy\n\nRevised.\n",
        pageId: PAGE_ID,
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(`/pages/${PAGE_ID}?saved=1`);
  });

  it("writes both halves in one submission", async () => {
    await savePage(
      saveForm({
        ...unchanged,
        contentMarkdown: "# Privacy\n\nRevised.\n",
        title: "Privacy notice",
      })
    );

    expect(mockUpdatePage).toHaveBeenCalledTimes(1);
    expect(mockCreatePageVersion).toHaveBeenCalledTimes(1);
  });

  it("writes to the translation the screen is showing and returns to it", async () => {
    const data = saveForm({
      ...unchanged,
      contentMarkdown: "# Privacy\n\nRevised.\n",
      title: "Privacy notice",
    });

    data.set("translation_locale", "en");

    await savePage(data);

    expect(mockUpdatePage).toHaveBeenCalledWith(
      expect.objectContaining({ translationLocale: "en" }),
      "en"
    );
    expect(mockCreatePageVersion).toHaveBeenCalledWith(
      expect.objectContaining({ translationLocale: "en" }),
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/pages/${PAGE_ID}?locale=en&saved=1`
    );
  });

  it("refuses a translation locale the console does not serve", async () => {
    const data = saveForm({ ...unchanged, title: "Privacy notice" });
    data.set("translation_locale", "fr");

    const state = await savePage(data);

    expect(mockUpdatePage).not.toHaveBeenCalled();
    expect(state).toEqual({
      fieldErrors: { translation_locale: "Choose a supported language." },
      message: "Choose a supported language.",
      ok: false,
    });
  });

  it("writes nothing when neither half changed", async () => {
    await savePage(saveForm(unchanged));

    expect(mockUpdatePage).not.toHaveBeenCalled();
    expect(mockCreatePageVersion).not.toHaveBeenCalled();
    expect(mockRedirect).toHaveBeenCalledWith(`/pages/${PAGE_ID}?saved=1`);
  });

  // Someone else may have renamed the translation since this screen loaded,
  // and the title it loaded would put the old one back.
  it.each([true, false])(
    "writes Show in footer as %s without the title or a version when only it changed",
    async (displayInFooter) => {
      await savePage(
        saveForm({
          ...unchanged,
          displayInFooter,
          initialDisplayInFooter: !displayInFooter,
        })
      );

      expect(mockUpdatePage).toHaveBeenCalledWith(
        expect.objectContaining({
          displayInFooter,
          pageId: PAGE_ID,
          title: undefined,
        }),
        "en"
      );
      expect(mockCreatePageVersion).not.toHaveBeenCalled();
      expect(mockRedirect).toHaveBeenCalledWith(`/pages/${PAGE_ID}?saved=1`);
    }
  );

  // Another language tab may have changed it since this one loaded, and an
  // unchanged box would put the old value back.
  it("leaves Show in footer out of a save that did not change it", async () => {
    await savePage(
      saveForm({
        ...unchanged,
        displayInFooter: true,
        initialDisplayInFooter: true,
        title: "Privacy notice",
      })
    );

    expect(mockUpdatePage).toHaveBeenCalledWith(
      expect.objectContaining({ displayInFooter: undefined }),
      "en"
    );
  });

  it("writes nothing when Show in footer is as it was loaded", async () => {
    await savePage(
      saveForm({
        ...unchanged,
        displayInFooter: false,
        initialDisplayInFooter: false,
      })
    );

    expect(mockUpdatePage).not.toHaveBeenCalled();
  });

  it("leaves the body alone when the title could not be saved, and says so", async () => {
    mockUpdatePage.mockResolvedValueOnce({
      message: "Could not save the page. Please try again later.",
      ok: false,
    });

    const state = await savePage(
      saveForm({
        ...unchanged,
        contentMarkdown: "# Privacy\n\nRevised.\n",
        title: "Privacy notice",
      })
    );

    expect(mockCreatePageVersion).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(state?.message).toBe(
      "The title and Show in footer could not be saved, so the content was not saved either. Could not save the page. Please try again later."
    );
  });

  it("reports that the title was saved when only the body failed", async () => {
    mockCreatePageVersion.mockResolvedValueOnce({
      message: "Could not save the page. Please try again later.",
      ok: false,
    });

    const state = await savePage(
      saveForm({
        ...unchanged,
        contentMarkdown: "# Privacy\n\nRevised.\n",
        title: "Privacy notice",
      })
    );

    expect(mockUpdatePage).toHaveBeenCalledTimes(1);
    expect(mockRedirect).not.toHaveBeenCalled();
    // What re-renders the screen with the written title and footer setting as
    // its new baseline, so a retry sends only the body.
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages:${PAGE_ID}`
    );
    expect(state?.message).toBe(
      "The title and Show in footer were saved, but the content could not be saved as a new draft version. Could not save the page. Please try again later."
    );
  });

  it("names only the body when the title was not part of the save", async () => {
    mockCreatePageVersion.mockResolvedValueOnce({
      message: "Could not save the page. Please try again later.",
      ok: false,
    });

    const state = await savePage(
      saveForm({ ...unchanged, contentMarkdown: "# Privacy\n\nRevised.\n" })
    );

    expect(state?.message).toBe(
      "The content could not be saved as a new draft version. Could not save the page. Please try again later."
    );
  });
});

const createForm = (): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);
  data.set("slug", "/login");
  data.set("title", "Help");

  return data;
};

describe("createPageAction", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("puts a slug failure on the slug field", async () => {
    mockCreatePage.mockResolvedValueOnce({
      field: "slug",
      message: "The site keeps this path.",
      ok: false,
    });

    const { createPageAction } = await import("./actions");
    const state = await createPageAction(null, createForm());

    expect(state).toEqual({
      fieldErrors: { slug: "The site keeps this path." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it.each(["", " ", "/", "//"])(
    "refuses the slug %j, which names no path, without calling the API",
    async (slug) => {
      const data = createForm();
      data.set("slug", slug);

      const { createPageAction } = await import("./actions");
      const state = await createPageAction(null, data);

      expect(state).toEqual({
        fieldErrors: { slug: "Slug is required." },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockCreatePage).not.toHaveBeenCalled();
    }
  );

  it("refuses a language the site does not offer", async () => {
    mockFindTenantLocales.mockResolvedValueOnce({
      defaultLocale: "ja",
      supportedLocales: ["ja", "en"],
    });
    const data = createForm();
    data.set("translation_locale", "ko");

    const { createPageAction } = await import("./actions");
    const state = await createPageAction(null, data);

    expect(state).toEqual({
      message:
        "This site does not offer that language. Switch it on under Settings first.",
      ok: false,
    });
    expect(mockCreatePage).not.toHaveBeenCalled();
  });
});

describe("createPageAction's first version", () => {
  beforeEach(() => {
    vi.resetModules();
    mockCreatePage.mockResolvedValue({
      ok: true,
      page: { id: PAGE_ID, locale: "ja" },
    });
    mockCreatePageVersion.mockResolvedValue({
      ok: true,
      version: { id: VERSION_ID },
    });
  });

  it("goes into the translation the page was created with", async () => {
    const data = createForm();
    data.set("content_markdown", "# Help\n");

    const { createPageAction } = await import("./actions");
    await createPageAction(null, data);

    expect(mockCreatePageVersion).toHaveBeenCalledWith(
      expect.objectContaining({ pageId: PAGE_ID, translationLocale: "ja" }),
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/pages/${PAGE_ID}?locale=ja&created=1`
    );
  });

  it("opens the created page, saying its content is unsaved, when the version fails", async () => {
    mockCreatePageVersion.mockResolvedValueOnce({
      message: "Could not save the page. Please try again later.",
      ok: false,
    });
    const data = createForm();
    data.set("content_markdown", "# Help\n");

    const { createPageAction } = await import("./actions");
    const state = await createPageAction(null, data);

    expect(state).toBeUndefined();
    expect(mockCreatePage).toHaveBeenCalledOnce();
    expect(mockRedirect).toHaveBeenCalledOnce();
    expect(mockRedirect).toHaveBeenCalledWith(
      `/pages/${PAGE_ID}?locale=ja&created_content_unsaved=1`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages`
    );
  });
});

describe("publishVersionAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockPublishPageVersion.mockResolvedValue({
      ok: true,
      version: { id: NEXT_VERSION_ID },
    });
  });

  it("publishes within the translation the version belongs to", async () => {
    const data = new FormData();
    data.set("tenant_id", TENANT_ID);
    data.set("page_id", PAGE_ID);
    data.set("version_id", NEXT_VERSION_ID);
    data.set("translation_locale", "en");

    const { publishVersionAction } = await import("./actions");
    await publishVersionAction(null, data);

    expect(mockPublishPageVersion).toHaveBeenCalledWith(
      {
        pageId: PAGE_ID,
        requireAgreement: false,
        tenantId: TENANT_ID,
        translationLocale: "en",
        versionId: NEXT_VERSION_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages:${PAGE_ID}`
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/pages/${PAGE_ID}?locale=en&published=1`
    );
  });
});

const publishForm = (requireAgreement: string): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);
  data.set("page_id", PAGE_ID);
  data.set("version_id", NEXT_VERSION_ID);
  data.set("translation_locale", "en");
  data.set("require_agreement", requireAgreement);

  return data;
};

describe("publishVersionAction on the terms of service or privacy policy", () => {
  beforeEach(() => {
    vi.resetModules();
    mockPublishPageVersion.mockResolvedValue({
      ok: true,
      version: { id: NEXT_VERSION_ID },
    });
  });

  it("asks readers to agree again when the publisher chose to", async () => {
    const { publishVersionAction } = await import("./actions");
    await publishVersionAction(null, publishForm("1"));

    expect(mockPublishPageVersion).toHaveBeenCalledWith(
      expect.objectContaining({ requireAgreement: true }),
      "en"
    );
  });

  it("publishes a correction when the publisher chose not to ask", async () => {
    const { publishVersionAction } = await import("./actions");
    await publishVersionAction(null, publishForm("0"));

    expect(mockPublishPageVersion).toHaveBeenCalledWith(
      expect.objectContaining({ requireAgreement: false }),
      "en"
    );
  });
});

/**
 * A form a publish, unpublish, or roll back control sends, with any field
 * replaced or, given `undefined`, left out.
 */
const versionForm = (
  overrides: Record<string, string | undefined> = {}
): FormData => {
  const values = {
    page_id: PAGE_ID,
    tenant_id: TENANT_ID,
    translation_locale: "en",
    version_id: NEXT_VERSION_ID,
    ...overrides,
  };

  const data = new FormData();

  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) {
      data.set(name, value);
    }
  }

  return data;
};

describe("publishVersionAction when it cannot publish", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("reports what the server refused and stays on the screen", async () => {
    mockPublishPageVersion.mockResolvedValueOnce({
      message: "The version no longer exists.",
      ok: false,
    });

    const { publishVersionAction } = await import("./actions");
    const state = await publishVersionAction(null, versionForm());

    expect(state).toEqual({
      message: "The version no longer exists.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("names the version that is missing before sending anything", async () => {
    const { publishVersionAction } = await import("./actions");

    const state = await publishVersionAction(
      null,
      versionForm({ version_id: undefined })
    );

    expect(mockPublishPageVersion).not.toHaveBeenCalled();
    expect(state).toEqual({ message: "The version ID is missing.", ok: false });
  });

  it("names the page that is missing before sending anything", async () => {
    const { publishVersionAction } = await import("./actions");

    const state = await publishVersionAction(
      null,
      versionForm({ page_id: "" })
    );

    expect(mockPublishPageVersion).not.toHaveBeenCalled();
    expect(state).toEqual({
      message: "The page ID to update is missing.",
      ok: false,
    });
  });

  it("refuses a language the console does not serve before sending anything", async () => {
    const { publishVersionAction } = await import("./actions");

    const state = await publishVersionAction(
      null,
      versionForm({ translation_locale: "xx" })
    );

    expect(mockPublishPageVersion).not.toHaveBeenCalled();
    expect(state).toMatchObject({ ok: false });
    expect(state?.message).toContain("Choose a supported language.");
  });
});

describe("unpublishPageAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockUnpublishPage.mockResolvedValue({ ok: true, page: { id: PAGE_ID } });
  });

  it("unpublishes the translation the screen shows", async () => {
    const { unpublishPageAction } = await import("./actions");
    await unpublishPageAction(null, versionForm({ version_id: undefined }));

    expect(mockUnpublishPage).toHaveBeenCalledWith(
      { pageId: PAGE_ID, tenantId: TENANT_ID, translationLocale: "en" },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages:${PAGE_ID}`
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/pages/${PAGE_ID}?locale=en&unpublished=1`
    );
  });

  it("reports what the server refused and stays on the screen", async () => {
    mockUnpublishPage.mockResolvedValueOnce({
      message: "The page no longer exists.",
      ok: false,
    });

    const { unpublishPageAction } = await import("./actions");
    const state = await unpublishPageAction(null, versionForm());

    expect(state).toEqual({ message: "The page no longer exists.", ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("names the page that is missing before sending anything", async () => {
    const { unpublishPageAction } = await import("./actions");

    const state = await unpublishPageAction(
      null,
      versionForm({ page_id: undefined })
    );

    expect(mockUnpublishPage).not.toHaveBeenCalled();
    expect(state).toEqual({
      message: "The page ID to update is missing.",
      ok: false,
    });
  });

  it("refuses a language the console does not serve before sending anything", async () => {
    const { unpublishPageAction } = await import("./actions");

    const state = await unpublishPageAction(
      null,
      versionForm({ translation_locale: "xx" })
    );

    expect(mockUnpublishPage).not.toHaveBeenCalled();
    expect(state).toMatchObject({ ok: false });
    expect(state?.message).toContain("Choose a supported language.");
  });
});

describe("rollbackVersionAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockRollbackPageVersion.mockResolvedValue({
      ok: true,
      version: { id: "VERSION003" },
    });
  });

  it("rolls back within the translation the version belongs to", async () => {
    const { rollbackVersionAction } = await import("./actions");
    await rollbackVersionAction(null, versionForm());

    expect(mockRollbackPageVersion).toHaveBeenCalledWith(
      {
        pageId: PAGE_ID,
        tenantId: TENANT_ID,
        translationLocale: "en",
        versionId: NEXT_VERSION_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages:${PAGE_ID}`
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/pages/${PAGE_ID}?locale=en&rolled_back=1`
    );
  });

  it("reports what the server refused and stays on the screen", async () => {
    mockRollbackPageVersion.mockResolvedValueOnce({
      message: "The version no longer exists.",
      ok: false,
    });

    const { rollbackVersionAction } = await import("./actions");
    const state = await rollbackVersionAction(null, versionForm());

    expect(state).toEqual({
      message: "The version no longer exists.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("names the version that is missing before sending anything", async () => {
    const { rollbackVersionAction } = await import("./actions");

    const state = await rollbackVersionAction(
      null,
      versionForm({ version_id: "  " })
    );

    expect(mockRollbackPageVersion).not.toHaveBeenCalled();
    expect(state).toEqual({ message: "The version ID is missing.", ok: false });
  });

  it("names the page that is missing before sending anything", async () => {
    const { rollbackVersionAction } = await import("./actions");

    const state = await rollbackVersionAction(
      null,
      versionForm({ page_id: undefined })
    );

    expect(mockRollbackPageVersion).not.toHaveBeenCalled();
    expect(state).toEqual({
      message: "The page ID to update is missing.",
      ok: false,
    });
  });

  it("refuses a language the console does not serve before sending anything", async () => {
    const { rollbackVersionAction } = await import("./actions");

    const state = await rollbackVersionAction(
      null,
      versionForm({ translation_locale: "xx" })
    );

    expect(mockRollbackPageVersion).not.toHaveBeenCalled();
    expect(state).toMatchObject({ ok: false });
    expect(state?.message).toContain("Choose a supported language.");
  });
});

const translationForm = (values: Record<string, string>): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);
  data.set("page_id", PAGE_ID);

  for (const [name, value] of Object.entries(values)) {
    data.set(name, value);
  }

  return data;
};

describe("readPageVersionAction", () => {
  const input = {
    pageId: PAGE_ID,
    tenantId: TENANT_ID,
    translationLocale: "en",
    versionId: VERSION_ID,
  };

  beforeEach(() => {
    vi.resetModules();
  });

  it("answers with the body of the version, read in the translation shown", async () => {
    mockGetPageVersion.mockResolvedValueOnce({
      ok: true,
      version: { contentMarkdown: "# Privacy\n", id: VERSION_ID },
    });

    const { readPageVersionAction } = await import("./actions");

    await expect(readPageVersionAction(input)).resolves.toEqual({
      contentMarkdown: "# Privacy\n",
      ok: true,
    });
    expect(mockGetPageVersion).toHaveBeenCalledWith(input, "en");
  });

  it("passes on why the version could not be read", async () => {
    mockGetPageVersion.mockResolvedValueOnce({
      message: "The page or version could not be found. Reload the page.",
      ok: false,
    });

    const { readPageVersionAction } = await import("./actions");

    await expect(readPageVersionAction(input)).resolves.toEqual({
      message: "The page or version could not be found. Reload the page.",
      ok: false,
    });
  });

  it("sends a read without a session to sign-in", async () => {
    await endSessionOnce(mockGetAccessToken, mockRedirect);
    const { readPageVersionAction } = await import("./actions");

    await expectSignInRedirect(readPageVersionAction(input));
    expect(mockGetPageVersion).not.toHaveBeenCalled();
  });

  it("refuses a request that names no version without reading anything", async () => {
    const { readPageVersionAction } = await import("./actions");

    const result = await readPageVersionAction({ ...input, versionId: " " });

    expect(result.ok).toBe(false);
    expect(mockGetPageVersion).not.toHaveBeenCalled();
  });

  it("refuses a translation in a locale this build does not serve", async () => {
    const { readPageVersionAction } = await import("./actions");

    const result = await readPageVersionAction({
      ...input,
      translationLocale: "xx",
    });

    expect(result.ok).toBe(false);
    expect(mockGetPageVersion).not.toHaveBeenCalled();
  });

  // The language of the answer is the operator's, read on the server; a
  // request has no say in it.
  it("words the answer in the language resolved for the tenant", async () => {
    mockGetPageVersion.mockResolvedValueOnce({
      ok: true,
      version: { contentMarkdown: "# Privacy\n", id: VERSION_ID },
    });

    const { readPageVersionAction } = await import("./actions");

    await readPageVersionAction(input);

    expect(mockGetAdminLocale).toHaveBeenCalledWith(TENANT_ID);
    expect(mockGetPageVersion).toHaveBeenCalledWith(input, "en");
  });

  it("refuses a request that names no tenant before reading anything", async () => {
    const { readPageVersionAction } = await import("./actions");

    const { tenantId: _tenantId, ...withoutTenant } = input;

    await expect(
      // SAFETY: a request made outside the console can leave out any field the
      // Action's type names; this one leaves out the tenant.
      readPageVersionAction(withoutTenant as typeof input)
    ).rejects.toThrow(TypeError);
    expect(mockGetAdminLocale).not.toHaveBeenCalled();
    expect(mockGetPageVersion).not.toHaveBeenCalled();
  });
});

describe("addPageTranslationAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockFindTenantLocales.mockResolvedValue({
      defaultLocale: "ja",
      supportedLocales: ["ja", "en"],
    });
    mockCreatePageTranslation.mockResolvedValue({
      ok: true,
      translation: { id: "TRANSLATION002", locale: "en" },
    });
  });

  it("adds the translation and opens it", async () => {
    const { addPageTranslationAction } = await import("./actions");
    await addPageTranslationAction(
      null,
      translationForm({ title: " Privacy policy ", translation_locale: "en" })
    );

    expect(mockCreatePageTranslation).toHaveBeenCalledWith(
      {
        pageId: PAGE_ID,
        tenantId: TENANT_ID,
        title: "Privacy policy",
        translationLocale: "en",
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages:${PAGE_ID}`
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/pages/${PAGE_ID}?locale=en&translation_added=1`
    );
  });

  it("asks for a title before sending anything", async () => {
    const { addPageTranslationAction } = await import("./actions");

    const state = await addPageTranslationAction(
      null,
      translationForm({ title: "  ", translation_locale: "en" })
    );

    expect(mockCreatePageTranslation).not.toHaveBeenCalled();
    expect(state).toEqual({ message: "Title is required.", ok: false });
  });

  it("refuses a language the site does not offer", async () => {
    const { addPageTranslationAction } = await import("./actions");

    const state = await addPageTranslationAction(
      null,
      translationForm({ title: "Privacy policy", translation_locale: "ko" })
    );

    expect(mockCreatePageTranslation).not.toHaveBeenCalled();
    expect(state).toEqual({
      message:
        "This site does not offer that language. Switch it on under Settings first.",
      ok: false,
    });
  });

  it("refuses when the languages the site offers cannot be read", async () => {
    mockFindTenantLocales.mockResolvedValueOnce(null);

    const { addPageTranslationAction } = await import("./actions");

    const state = await addPageTranslationAction(
      null,
      translationForm({ title: "Privacy policy", translation_locale: "en" })
    );

    expect(mockCreatePageTranslation).not.toHaveBeenCalled();
    expect(state).toEqual({
      message:
        "Could not check the languages this site offers. Please try again later.",
      ok: false,
    });
  });

  it("reports what the server refused", async () => {
    mockCreatePageTranslation.mockResolvedValueOnce({
      message:
        "This page already has a translation in that language. Reload the page.",
      ok: false,
    });

    const { addPageTranslationAction } = await import("./actions");

    const state = await addPageTranslationAction(
      null,
      translationForm({ title: "Privacy policy", translation_locale: "en" })
    );

    expect(mockRedirect).not.toHaveBeenCalled();
    expect(state).toEqual({
      message:
        "This page already has a translation in that language. Reload the page.",
      ok: false,
    });
  });
});

describe("deletePageTranslationAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockDeletePageTranslation.mockResolvedValue({ ok: true });
  });

  it("deletes the translation and returns to the page's default one", async () => {
    const { deletePageTranslationAction } = await import("./actions");
    await deletePageTranslationAction(
      null,
      translationForm({ translation_locale: "en" })
    );

    expect(mockDeletePageTranslation).toHaveBeenCalledWith(
      { pageId: PAGE_ID, tenantId: TENANT_ID, translationLocale: "en" },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages:${PAGE_ID}`
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/pages/${PAGE_ID}?translation_deleted=1`
    );
  });

  it("reports the refusal to delete the last translation", async () => {
    mockDeletePageTranslation.mockResolvedValueOnce({
      message:
        "A page keeps at least one translation, so its last one cannot be deleted.",
      ok: false,
    });

    const { deletePageTranslationAction } = await import("./actions");

    const state = await deletePageTranslationAction(
      null,
      translationForm({ translation_locale: "ja" })
    );

    expect(mockRedirect).not.toHaveBeenCalled();
    expect(state).toEqual({
      message:
        "A page keeps at least one translation, so its last one cannot be deleted.",
      ok: false,
    });
  });
});

const deleteForm = (slugConfirmation: string): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);
  data.set("page_id", PAGE_ID);
  data.set("slug_confirmation", slugConfirmation);

  return data;
};

const deletePage = async (formData: FormData) => {
  const { deletePageAction } = await import("./actions");

  return await deletePageAction(null, formData);
};

describe("deletePageAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetPage.mockResolvedValue({
      ok: true,
      page: { id: PAGE_ID, slug: "/about", title: "About us" },
    });
  });

  it("refuses a slug that is not the page's without calling the API", async () => {
    const result = await deletePage(deleteForm("/about-us"));

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(result).toEqual({
      message: "The slug entered is not this page's slug.",
      ok: false,
    });
    expect(mockDeletePage).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses an empty confirmation for a page stored with an empty slug", async () => {
    mockGetPage.mockResolvedValueOnce({
      ok: true,
      page: { id: PAGE_ID, slug: "", title: "Home" },
    });

    const result = await deletePage(deleteForm(""));

    expect(result).toEqual({
      message: "The slug entered is not this page's slug.",
      ok: false,
    });
    expect(mockDeletePage).not.toHaveBeenCalled();
  });

  it("says a page deleted already is gone", async () => {
    mockGetPage.mockResolvedValueOnce({ notFound: true, ok: false });

    const result = await deletePage(deleteForm("/about"));

    expect(result).toEqual({
      message: "This page has already been deleted. Go back to the page list.",
      ok: false,
    });
    expect(mockDeletePage).not.toHaveBeenCalled();
  });

  it("links a refusal for a published page to the translation that is published", async () => {
    mockDeletePage.mockResolvedValueOnce({
      message: "This page cannot be deleted while it is published.",
      ok: false,
      reference: "unpublish",
    });
    mockListPageTranslations.mockResolvedValueOnce({
      ok: true,
      translations: [
        { id: "T-en", locale: "en", publishedVersionId: "", title: "About" },
        { id: "T-ja", locale: "ja", publishedVersionId: "V1", title: "About" },
      ],
    });

    const result = await deletePage(deleteForm("/about"));

    expect(result).toEqual({
      link: { href: `/pages/${PAGE_ID}?locale=ja`, reference: "unpublish" },
      message: "This page cannot be deleted while it is published.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("links a refusal for the terms of service to where they are named", async () => {
    mockDeletePage.mockResolvedValueOnce({
      message: "This page cannot be deleted while it is named.",
      ok: false,
      reference: "legal_pages",
    });

    const result = await deletePage(deleteForm("about"));

    expect(result).toEqual({
      link: {
        href: "/settings#terms-and-privacy-policy",
        reference: "legal_pages",
      },
      message: "This page cannot be deleted while it is named.",
      ok: false,
    });
  });

  it("keeps a refusal nothing clears without a link", async () => {
    mockDeletePage.mockResolvedValueOnce({
      message: "This page cannot be deleted: readers agreed to it.",
      ok: false,
    });

    const result = await deletePage(deleteForm("/about"));

    expect(result).toEqual({
      message: "This page cannot be deleted: readers agreed to it.",
      ok: false,
    });
  });

  it("deletes the page and names it to the page list", async () => {
    mockDeletePage.mockResolvedValueOnce({ ok: true });

    await deletePage(deleteForm("about"));

    expect(mockDeletePage).toHaveBeenCalledWith(
      { pageId: PAGE_ID, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-pages:${PAGE_ID}`
    );
    expect(mockRedirect).toHaveBeenCalledWith("/pages?deleted=1");
  });

  it("deletes a page stored with an empty slug once / is typed", async () => {
    mockGetPage.mockResolvedValueOnce({
      ok: true,
      page: { id: PAGE_ID, slug: "", title: "Home" },
    });
    mockDeletePage.mockResolvedValueOnce({ ok: true });

    await deletePage(deleteForm("/"));

    expect(mockDeletePage).toHaveBeenCalledWith(
      { pageId: PAGE_ID, tenantId: TENANT_ID },
      "en"
    );
  });

  it("reads and deletes nothing for an operator the tenant turns away", async () => {
    const loginRedirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminSession.mockRejectedValueOnce(loginRedirect);

    await expect(deletePage(deleteForm("/about"))).rejects.toBe(loginRedirect);

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockGetPage).not.toHaveBeenCalled();
    expect(mockListPageTranslations).not.toHaveBeenCalled();
    expect(mockDeletePage).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const expectNothingSent = () => {
  for (const write of [
    mockCreatePage,
    mockUpdatePage,
    mockCreatePageVersion,
    mockPublishPageVersion,
    mockUnpublishPage,
    mockRollbackPageVersion,
    mockCreatePageTranslation,
    mockDeletePageTranslation,
    mockDeletePage,
  ]) {
    expect(write).not.toHaveBeenCalled();
  }

  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  const writes = [
    [
      "createPageAction",
      async (actions: typeof import("./actions")) => {
        const data = createForm();

        data.set("slug", "/help");

        return await actions.createPageAction(null, data);
      },
    ],
    [
      "savePageAction",
      async (actions: typeof import("./actions")) =>
        await actions.savePageAction(
          null,
          saveForm({ ...unchanged, title: "Privacy notice" })
        ),
    ],
    [
      "savePageAction with only the body changed",
      async (actions: typeof import("./actions")) =>
        await actions.savePageAction(
          null,
          saveForm({ ...unchanged, contentMarkdown: "# Privacy notice\n" })
        ),
    ],
    [
      "publishVersionAction",
      async (actions: typeof import("./actions")) =>
        await actions.publishVersionAction(null, versionForm()),
    ],
    [
      "unpublishPageAction",
      async (actions: typeof import("./actions")) =>
        await actions.unpublishPageAction(
          null,
          versionForm({ version_id: undefined })
        ),
    ],
    [
      "rollbackVersionAction",
      async (actions: typeof import("./actions")) =>
        await actions.rollbackVersionAction(null, versionForm()),
    ],
    [
      "addPageTranslationAction",
      async (actions: typeof import("./actions")) =>
        await actions.addPageTranslationAction(
          null,
          translationForm({ title: "About us", translation_locale: "en" })
        ),
    ],
    [
      "deletePageTranslationAction",
      async (actions: typeof import("./actions")) =>
        await actions.deletePageTranslationAction(
          null,
          translationForm({ translation_locale: "en" })
        ),
    ],
    [
      "deletePageAction",
      async (actions: typeof import("./actions")) =>
        await actions.deletePageAction(null, deleteForm("/about")),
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

/** `data` with the id it carries under `name` replaced by one that is not. */
const withMalformedId = (data: FormData, name: string): FormData => {
  data.set(name, "not-an-id");

  return data;
};

describe("an id that is not a record id", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  const malformedPage = {
    message: "The page ID to update is missing.",
    ok: false,
  };

  const malformedVersion = { message: "The version ID is missing.", ok: false };

  it.each([
    [
      "savePageAction's page",
      {
        ...malformedPage,
        fieldErrors: { page_id: malformedPage.message },
      },
      async (actions: typeof import("./actions")) =>
        await actions.savePageAction(
          null,
          withMalformedId(
            saveForm({ ...unchanged, title: "Privacy notice" }),
            "page_id"
          )
        ),
    ],
    [
      "publishVersionAction's page",
      malformedPage,
      async (actions: typeof import("./actions")) =>
        await actions.publishVersionAction(
          null,
          withMalformedId(versionForm(), "page_id")
        ),
    ],
    [
      "publishVersionAction's version",
      malformedVersion,
      async (actions: typeof import("./actions")) =>
        await actions.publishVersionAction(
          null,
          withMalformedId(versionForm(), "version_id")
        ),
    ],
    [
      "unpublishPageAction's page",
      malformedPage,
      async (actions: typeof import("./actions")) =>
        await actions.unpublishPageAction(
          null,
          withMalformedId(versionForm(), "page_id")
        ),
    ],
    [
      "rollbackVersionAction's page",
      malformedPage,
      async (actions: typeof import("./actions")) =>
        await actions.rollbackVersionAction(
          null,
          withMalformedId(versionForm(), "page_id")
        ),
    ],
    [
      "rollbackVersionAction's version",
      malformedVersion,
      async (actions: typeof import("./actions")) =>
        await actions.rollbackVersionAction(
          null,
          withMalformedId(versionForm(), "version_id")
        ),
    ],
    [
      "readPageVersionAction's page",
      malformedPage,
      async (actions: typeof import("./actions")) =>
        await actions.readPageVersionAction({
          pageId: "not-an-id",
          tenantId: TENANT_ID,
          translationLocale: "en",
          versionId: VERSION_ID,
        }),
    ],
    [
      "readPageVersionAction's version",
      malformedVersion,
      async (actions: typeof import("./actions")) =>
        await actions.readPageVersionAction({
          pageId: PAGE_ID,
          tenantId: TENANT_ID,
          translationLocale: "en",
          versionId: "not-an-id",
        }),
    ],
    [
      "addPageTranslationAction's page",
      malformedPage,
      async (actions: typeof import("./actions")) =>
        await actions.addPageTranslationAction(
          null,
          withMalformedId(
            translationForm({ title: "About us", translation_locale: "en" }),
            "page_id"
          )
        ),
    ],
    [
      "deletePageTranslationAction's page",
      malformedPage,
      async (actions: typeof import("./actions")) =>
        await actions.deletePageTranslationAction(
          null,
          withMalformedId(
            translationForm({ translation_locale: "en" }),
            "page_id"
          )
        ),
    ],
    [
      "deletePageAction's page",
      malformedPage,
      async (actions: typeof import("./actions")) =>
        await actions.deletePageAction(
          null,
          withMalformedId(deleteForm("/about"), "page_id")
        ),
    ],
  ] as const)("%s is refused before any request", async (_name, state, run) => {
    await expect(run(await import("./actions"))).resolves.toEqual(state);

    expectNothingSent();
    expect(mockGetPage).not.toHaveBeenCalled();
    expect(mockGetPageVersion).not.toHaveBeenCalled();
  });
});
