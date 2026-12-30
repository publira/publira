import { CrawlerPurpose } from "@publira/api-client/admin/tenant";
import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
  mockGetTenantCrawlerSettingsApi,
  mockUpdateTenantCrawlerSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantCrawlerSettingsApi: vi.fn(),
  mockUpdateTenantCrawlerSettingsApi: vi.fn(),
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
      getTenantCrawlerSettings: mockGetTenantCrawlerSettingsApi,
      updateTenantCrawlerSettings: mockUpdateTenantCrawlerSettingsApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const SETTINGS = {
  excludedPaths: ["/drafts"],
  excludedUserAgents: ["GPTBot", "Googlebot-Image"],
};

const KNOWN_CRAWLERS = [
  {
    operator: "OpenAI",
    purpose: CrawlerPurpose.AI_TRAINING,
    userAgent: "GPTBot",
  },
  {
    operator: "Perplexity",
    purpose: CrawlerPurpose.AI_ASSISTANT,
    userAgent: "PerplexityBot",
  },
  {
    operator: "Google",
    purpose: CrawlerPurpose.IMAGE_SEARCH,
    userAgent: "Googlebot-Image",
  },
];

const fieldViolation = (field: string) =>
  new ConnectError("rejected", Code.InvalidArgument, undefined, [
    { desc: BadRequestSchema, value: { fieldViolations: [{ field }] } },
  ]);

describe("tenant-crawler-settings", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads the setting and the crawlers it may name under the tenant's tag", async () => {
    mockGetTenantCrawlerSettingsApi.mockResolvedValueOnce({
      knownCrawlers: KNOWN_CRAWLERS,
      revision: 4n,
      settings: { ...SETTINGS, revision: 4n },
    });

    const { getTenantCrawlerSettings } =
      await import("./tenant-crawler-settings");

    const result = await getTenantCrawlerSettings();

    expect(result).toEqual({
      knownCrawlers: [
        { operator: "OpenAI", purpose: "ai_training", userAgent: "GPTBot" },
        {
          operator: "Perplexity",
          purpose: "ai_assistant",
          userAgent: "PerplexityBot",
        },
        {
          operator: "Google",
          purpose: "image_search",
          userAgent: "Googlebot-Image",
        },
      ],
      ok: true,
      settings: { ...SETTINGS, revision: 4n },
    });
    expect(mockGetTenantCrawlerSettingsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:console-crawler-settings"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  // Dropping it would make the next save lift the tenant's exclusion of it.
  it("keeps a crawler of a purpose this console does not know, as another crawler", async () => {
    mockGetTenantCrawlerSettingsApi.mockResolvedValueOnce({
      knownCrawlers: [
        { operator: "Example", purpose: 99, userAgent: "ExampleBot" },
      ],
    });

    const { getTenantCrawlerSettings } =
      await import("./tenant-crawler-settings");

    await expect(getTenantCrawlerSettings()).resolves.toEqual({
      knownCrawlers: [
        { operator: "Example", purpose: "other", userAgent: "ExampleBot" },
      ],
      ok: true,
      settings: { excludedPaths: [], excludedUserAgents: [], revision: 0n },
    });
  });

  it("confirms the operator of the screen's tenant before getTenantCrawlerSettings reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getTenantCrawlerSettings } =
      await import("./tenant-crawler-settings");

    await expect(getTenantCrawlerSettings()).rejects.toBe(redirect);
    expect(mockGetTenantCrawlerSettingsApi).not.toHaveBeenCalled();
  });

  it("reports a failed read without naming a setting and drops the cache entry", async () => {
    mockGetTenantCrawlerSettingsApi.mockRejectedValueOnce(
      new ConnectError("tenant unavailable", Code.Unavailable)
    );

    const { getTenantCrawlerSettings } =
      await import("./tenant-crawler-settings");

    const result = await getTenantCrawlerSettings();

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("settings");
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantCrawlerSettingsApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantCrawlerSettings } =
      await import("./tenant-crawler-settings");

    await expect(getTenantCrawlerSettings()).rejects.toThrow(Error);
  });

  it("saves the whole setting and answers it as the server stored it", async () => {
    mockUpdateTenantCrawlerSettingsApi.mockResolvedValueOnce({
      revision: 5n,
      settings: { excludedPaths: ["/drafts"], excludedUserAgents: ["GPTBot"] },
    });

    const { updateTenantCrawlerSettings } =
      await import("./tenant-crawler-settings");

    const result = await updateTenantCrawlerSettings(
      {
        excludedPaths: ["/drafts/", "/drafts"],
        excludedUserAgents: ["GPTBot"],
        expectedRevision: 4n,
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      ok: true,
      settings: {
        excludedPaths: ["/drafts"],
        excludedUserAgents: ["GPTBot"],
        revision: 5n,
      },
    });
    expect(mockUpdateTenantCrawlerSettingsApi).toHaveBeenCalledWith(
      {
        settings: {
          excludedPaths: ["/drafts/", "/drafts"],
          excludedUserAgents: ["GPTBot"],
        },
        expectedRevision: 4n,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "settings.excluded_paths[1]",
      {
        excludedPaths:
          '"/members" cannot be excluded. Check the path and save again.',
      },
    ],
    ["settings.excluded_paths", { excludedPaths: "List at most 100 paths." }],
    [
      "settings.excluded_user_agents[0]",
      {
        excludedUserAgents:
          "Applebot can no longer be excluded. Reload the page and choose again.",
      },
    ],
  ])(
    "words the server's refusal of %s for the part it belongs to",
    async (field, fieldErrors) => {
      mockUpdateTenantCrawlerSettingsApi.mockRejectedValueOnce(
        fieldViolation(field)
      );

      const { updateTenantCrawlerSettings } =
        await import("./tenant-crawler-settings");

      const result = await updateTenantCrawlerSettings(
        {
          excludedPaths: ["/drafts", "/members"],
          excludedUserAgents: ["Applebot"],
          expectedRevision: 0n,
          tenantId: "T",
        },
        "en"
      );

      expect(result).toEqual({
        fieldErrors,
        message: Object.values(fieldErrors)[0],
        ok: false,
      });
    }
  );

  it("leaves an ended session to the caller's sign-in redirect", async () => {
    mockUpdateTenantCrawlerSettingsApi.mockRejectedValueOnce(
      new ConnectError("expired", Code.Unauthenticated)
    );

    const { updateTenantCrawlerSettings } =
      await import("./tenant-crawler-settings");

    await expect(
      updateTenantCrawlerSettings(
        {
          excludedPaths: [],
          excludedUserAgents: [],
          expectedRevision: 0n,
          tenantId: "T",
        },
        "en"
      )
    ).rejects.toBeInstanceOf(ConnectError);
  });

  it("asks the operator to reload after a stale save", async () => {
    mockUpdateTenantCrawlerSettingsApi.mockRejectedValueOnce(
      new ConnectError("stale", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "TENANT_SETTINGS_CHANGED" },
        },
      ])
    );

    const { updateTenantCrawlerSettings } =
      await import("./tenant-crawler-settings");

    await expect(
      updateTenantCrawlerSettings(
        {
          excludedPaths: [],
          excludedUserAgents: [],
          expectedRevision: 2n,
          tenantId: "T",
        },
        "en"
      )
    ).resolves.toEqual({
      message:
        "These crawler exclusions changed elsewhere while this page was open. Reload the page and try again.",
      ok: false,
    });
  });
});
