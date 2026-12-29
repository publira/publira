import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import {
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getPlatformSearchSettings,
  getPlatformSearchSettingsForCookieLocale,
  platformSearchSettingsCacheTag,
  searchTestFailureMessage,
  testPlatformSearchConnection,
  updatePlatformSearchSettings,
} from "./search-settings";
import type { PlatformSearchInput } from "./search-settings";

// The RPCs that ask for a re-authentication carry the session alone here: the
// step-up token beside it is read from a cookie these tests do not set.
vi.mock("./step-up", () => ({
  stepUpCallOptions: (sessionId: string) =>
    Promise.resolve({ headers: { Authorization: `Bearer ${sessionId}` } }),
}));

const {
  mockCacheLife,
  mockCacheTag,
  mockGetLocale,
  mockGetPlatformLocale,
  mockGetPlatformSearchSettings,
  mockResolveSessionId,
  mockTestPlatformSearchConnection,
  mockUpdatePlatformSearchSettings,
  mockVerifyPlatformSession,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetLocale: vi.fn(),
  mockGetPlatformLocale: vi.fn(),
  mockGetPlatformSearchSettings: vi.fn(),
  mockResolveSessionId: vi.fn(),
  mockTestPlatformSearchConnection: vi.fn(),
  mockUpdatePlatformSearchSettings: vi.fn(),
  mockVerifyPlatformSession: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./auth-session", () => ({
  verifyPlatformSession: mockVerifyPlatformSession,
}));

vi.mock("./locale", () => ({
  getLocale: mockGetLocale,
  getPlatformLocale: mockGetPlatformLocale,
}));

vi.mock("./api-client", () => ({
  SHARED_READ_CACHE_LIFE: "minutes",
  apiClient: {
    searchSettings: {
      getPlatformSearchSettings: mockGetPlatformSearchSettings,
      testPlatformSearchConnection: mockTestPlatformSearchConnection,
      updatePlatformSearchSettings: mockUpdatePlatformSearchSettings,
    },
  },
  buildSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveSessionId,
}));

/** OpenSearch saved and answering, the way the API reports it. */
const servingSettings = {
  analysis:
    '{"analyzer":{"written_form":{"tokenizer":"ja_search","type":"custom"}},"filter":{}}',
  buildState: 1,
  defaultAnalysis: true,
  engine: 2,
  hasPassword: true,
  index: "publira-catalog",
  revision: 3n,
  serving: {
    engine: 2,
    index: "publira-catalog",
    revision: 3n,
    since: "2026-10-01T00:00:00Z",
    url: "https://search.example.com",
  },
  url: "https://search.example.com",
  username: "publira",
};

const input: PlatformSearchInput = {
  engine: "opensearch",
  index: "publira-catalog",
  password: "",
  passwordUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
  url: "https://search.example.com",
  username: "publira",
};

beforeEach(() => {
  mockResolveSessionId.mockResolvedValue("sess_abc");
  mockGetLocale.mockResolvedValue("en");
  mockGetPlatformLocale.mockResolvedValue("en");
  mockVerifyPlatformSession.mockResolvedValue({
    name: "Admin",
    publicId: "usr_1",
    role: "platform_super_admin",
  });
});

describe("getPlatformSearchSettings", () => {
  it("returns the saved values, what the search answers from, and the revision", async () => {
    mockGetPlatformSearchSettings.mockResolvedValueOnce({
      settings: servingSettings,
    });

    await expect(getPlatformSearchSettings()).resolves.toEqual({
      ok: true,
      settings: {
        analysis: `{
  "analyzer": {
    "written_form": {
      "tokenizer": "ja_search",
      "type": "custom"
    }
  },
  "filter": {}
}`,
        buildFailure: null,
        buildState: "serving",
        defaultAnalysis: true,
        engine: "opensearch",
        hasPassword: true,
        index: "publira-catalog",
        localeAnalyses: {},
        revision: 3n,
        serving: {
          engine: "opensearch",
          index: "publira-catalog",
          revision: 3n,
          since: "2026-10-01T00:00:00Z",
          url: "https://search.example.com",
        },
        url: "https://search.example.com",
        username: "publira",
      },
    });
    expect(mockGetPlatformSearchSettings).toHaveBeenCalledWith(
      {},
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(platformSearchSettingsCacheTag).toBe("platform:search-settings");
    expect(mockCacheTag).toHaveBeenCalledWith(platformSearchSettingsCacheTag);
    expect(mockCacheLife).toHaveBeenCalledWith("minutes");
  });

  // Only the whitespace between tokens is the console's: a number keeps the
  // spelling it was saved with, and a string keeps its escapes and brackets.
  it("lays the definition out for editing without respelling it", async () => {
    mockGetPlatformSearchSettings.mockResolvedValueOnce({
      settings: {
        ...servingSettings,
        analysis:
          '{"filter":{"pairs":{"max_shingle_size":12345678901234567890,"token_separator":"\\",{}[]:\\"x","type":"shingle"}},"tokenizer":{"t":{"stopwords":[]}}}',
        defaultAnalysis: false,
      },
    });

    const result = await getPlatformSearchSettings();

    expect(result).toMatchObject({ settings: { defaultAnalysis: false } });
    expect(result.ok && result.settings.analysis).toBe(`{
  "filter": {
    "pairs": {
      "max_shingle_size": 12345678901234567890,
      "token_separator": "\\",{}[]:\\"x",
      "type": "shingle"
    }
  },
  "tokenizer": {
    "t": {
      "stopwords": []
    }
  }
}`);
  });

  it("lays out the definitions of the languages that have their own, by language", async () => {
    mockGetPlatformSearchSettings.mockResolvedValueOnce({
      settings: {
        ...servingSettings,
        localeAnalyses: [
          { analysis: '{"analyzer":{}}', locale: "en" },
          { analysis: '{"tokenizer":{}}', locale: "zh-Hant" },
          // A language a newer server indexes and this console has no tab for.
          { analysis: "{}", locale: "fr" },
        ],
      },
    });

    const result = await getPlatformSearchSettings();

    expect(result.ok && result.settings.localeAnalyses).toEqual({
      en: '{\n  "analyzer": {}\n}',
      "zh-Hant": '{\n  "tokenizer": {}\n}',
    });
  });

  it("reads a platform with nothing saved as the SQL engine at revision 0", async () => {
    mockGetPlatformSearchSettings.mockResolvedValueOnce({ settings: {} });

    await expect(getPlatformSearchSettings()).resolves.toMatchObject({
      ok: true,
      settings: {
        buildState: "serving",
        engine: "sql",
        revision: 0n,
        serving: { engine: "sql", revision: 0n, since: "" },
      },
    });
  });

  // The worker finishes a build without a write through this console, so an
  // entry holding a pending build must not outlive the screen's own refresh.
  it("keeps a pending build for seconds rather than minutes", async () => {
    mockGetPlatformSearchSettings.mockResolvedValueOnce({
      settings: {
        ...servingSettings,
        buildState: 2,
        revision: 4n,
        serving: { engine: 1, index: "", revision: 2n, since: "", url: "" },
      },
    });

    await expect(getPlatformSearchSettings()).resolves.toMatchObject({
      ok: true,
      settings: {
        buildFailure: null,
        buildState: "building",
        serving: { engine: "sql", revision: 2n },
      },
    });
    expect(mockCacheLife).toHaveBeenCalledWith("seconds");
    expect(mockCacheLife).not.toHaveBeenCalledWith("minutes");
  });

  it("carries the failure of the last build", async () => {
    mockGetPlatformSearchSettings.mockResolvedValueOnce({
      settings: {
        ...servingSettings,
        buildFailure: {
          error: "index_not_found_exception",
          failedAt: "2026-10-02T03:04:05Z",
        },
        buildState: 3,
      },
    });

    await expect(getPlatformSearchSettings()).resolves.toMatchObject({
      ok: true,
      settings: {
        buildFailure: {
          error: "index_not_found_exception",
          failedAt: "2026-10-02T03:04:05Z",
        },
        buildState: "failed",
      },
    });
  });

  it("leaves the API uncalled when the session is rejected", async () => {
    mockVerifyPlatformSession.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT:/login")
    );

    await expect(getPlatformSearchSettings()).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockGetPlatformSearchSettings).not.toHaveBeenCalled();
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetPlatformSearchSettings.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(getPlatformSearchSettings()).rejects.toThrow(
      "Could not load the search settings. Reload the screen and try again."
    );
    expect(mockCacheLife).toHaveBeenLastCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("words a screen's failure in the root locale and an action's in the cookie locale", async () => {
    mockGetLocale.mockResolvedValue("ja");
    mockGetPlatformLocale.mockResolvedValue("en");
    mockGetPlatformSearchSettings
      .mockRejectedValueOnce(
        new ConnectError("upstream down", Code.Unavailable)
      )
      .mockRejectedValueOnce(
        new ConnectError("upstream down", Code.Unavailable)
      );

    await expect(getPlatformSearchSettings()).resolves.toEqual({
      message:
        "サーバーに接続できませんでした。時間をおいて再試行してください。",
      ok: false,
    });
    await expect(getPlatformSearchSettingsForCookieLocale()).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });
});

describe("updatePlatformSearchSettings", () => {
  it("sends the form values as the API's enum with the revision the screen was rendered at", async () => {
    mockUpdatePlatformSearchSettings.mockResolvedValueOnce({
      settings: { ...servingSettings, buildState: 2, revision: 4n },
    });

    const result = await updatePlatformSearchSettings(input, 3n, "en");

    expect(mockUpdatePlatformSearchSettings).toHaveBeenCalledWith(
      {
        engine: 2,
        expectedRevision: 3n,
        index: "publira-catalog",
        localeAnalyses: [],
        password: "",
        passwordUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
        url: "https://search.example.com",
        username: "publira",
      },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
    expect(result).toMatchObject({
      ok: true,
      settings: { buildState: "building", revision: 4n },
    });
  });

  it("names Elasticsearch by its own enum value", async () => {
    mockUpdatePlatformSearchSettings.mockResolvedValueOnce({
      settings: servingSettings,
    });

    await updatePlatformSearchSettings(
      { ...input, engine: "elasticsearch" },
      3n,
      "en"
    );

    expect(mockUpdatePlatformSearchSettings).toHaveBeenCalledWith(
      expect.objectContaining({ engine: 3 }),
      expect.anything()
    );
  });

  it("tells the operator to reload when another session saved first", async () => {
    mockUpdatePlatformSearchSettings.mockRejectedValueOnce(
      new ConnectError(
        "platform search settings have changed since they were read",
        Code.FailedPrecondition
      )
    );

    await expect(
      updatePlatformSearchSettings(input, 3n, "en")
    ).resolves.toEqual({
      message:
        "Another operator changed the search settings, so nothing was saved. Reload the screen and try again.",
      ok: false,
    });
  });

  it("localizes a missing secret encryption key", async () => {
    mockUpdatePlatformSearchSettings.mockRejectedValueOnce(
      new ConnectError(
        "secret encryption unavailable",
        Code.FailedPrecondition,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: {
              domain: "publira",
              reason: RPC_ERROR_REASON.secretEncryptionUnavailable,
            },
          },
        ]
      )
    );

    await expect(
      updatePlatformSearchSettings(
        {
          ...input,
          password: "s3cret",
          passwordUpdateMode: SECRET_UPDATE_MODE_REPLACE,
        },
        3n,
        "en"
      )
    ).resolves.toEqual({
      message:
        "The API server cannot encrypt or decrypt a saved secret because PUBLIRA_SECRET_ENCRYPTION_KEYS is unavailable. Configure the key and restart the API server.",
      ok: false,
    });
  });

  it("rethrows an error it cannot classify", async () => {
    const error = new ConnectError("boom", Code.Internal);
    mockUpdatePlatformSearchSettings.mockRejectedValueOnce(error);

    await expect(updatePlatformSearchSettings(input, 3n, "en")).rejects.toBe(
      error
    );
  });
});

describe("updatePlatformSearchSettings with a text analysis", () => {
  it("sends a definition to save", async () => {
    mockUpdatePlatformSearchSettings.mockResolvedValueOnce({
      settings: { ...servingSettings, buildState: 2, revision: 4n },
    });

    await updatePlatformSearchSettings(
      { ...input, analysis: { definition: "{}", mode: "replace" } },
      3n,
      "en"
    );

    expect(mockUpdatePlatformSearchSettings).toHaveBeenCalledWith(
      expect.objectContaining({ analysis: "{}", analysisUpdateMode: 2 }),
      expect.anything()
    );
  });

  it("goes back to the default", async () => {
    mockUpdatePlatformSearchSettings.mockResolvedValueOnce({
      settings: { ...servingSettings, buildState: 2, revision: 4n },
    });

    await updatePlatformSearchSettings(
      { ...input, analysis: { mode: "default" } },
      3n,
      "en"
    );

    expect(mockUpdatePlatformSearchSettings).toHaveBeenCalledWith(
      expect.objectContaining({ analysis: "", analysisUpdateMode: 3 }),
      expect.anything()
    );
  });

  it("hands the engine's reason for a refused definition back as the field's error", async () => {
    const reason =
      "the search engine refused the analysis definition: illegal_argument_exception: Unknown tokenizer type [nori_tokenizer]";

    mockUpdatePlatformSearchSettings.mockRejectedValueOnce(
      new ConnectError(reason, Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "analysis" }] },
        },
      ])
    );

    await expect(
      updatePlatformSearchSettings(
        { ...input, analysis: { definition: "{}", mode: "replace" } },
        3n,
        "en"
      )
    ).resolves.toEqual({
      fieldErrors: { analysis: "Please check the information you entered." },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("puts a kept password refused for another URL on the password field", async () => {
    mockUpdatePlatformSearchSettings.mockRejectedValueOnce(
      new ConnectError(
        "the saved password belongs to another URL; give the password as well",
        Code.InvalidArgument,
        undefined,
        [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: "password" }] },
          },
        ]
      )
    );

    await expect(
      updatePlatformSearchSettings(
        { ...input, url: "https://search.elsewhere.example" },
        3n,
        "en"
      )
    ).resolves.toEqual({
      fieldErrors: {
        password:
          "The saved password is kept only for the URL it was saved for. To save another URL, choose Replace credentials and enter the username and the password again.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
  });
});

describe("updatePlatformSearchSettings with a language's own text analysis", () => {
  it("sends a definition to save as the language's own, and leaves the shared one", async () => {
    mockUpdatePlatformSearchSettings.mockResolvedValueOnce({
      settings: { ...servingSettings, buildState: 2, revision: 4n },
    });

    await updatePlatformSearchSettings(
      {
        ...input,
        localeAnalyses: [{ definition: "{}", locale: "en", mode: "replace" }],
      },
      3n,
      "en"
    );

    const [request] = mockUpdatePlatformSearchSettings.mock.calls[0] ?? [];
    expect(request).toMatchObject({
      localeAnalyses: [{ analysis: "{}", locale: "en", mode: 2 }],
    });
    expect(request).not.toHaveProperty("analysisUpdateMode");
  });

  it("builds a language from the shared definition again", async () => {
    mockUpdatePlatformSearchSettings.mockResolvedValueOnce({
      settings: { ...servingSettings, buildState: 2, revision: 4n },
    });

    await updatePlatformSearchSettings(
      { ...input, localeAnalyses: [{ locale: "ko", mode: "shared" }] },
      3n,
      "en"
    );

    expect(mockUpdatePlatformSearchSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        localeAnalyses: [{ analysis: "", locale: "ko", mode: 3 }],
      }),
      expect.anything()
    );
  });

  it("hands the engine's reason for a refused definition back as the field's error, naming its language", async () => {
    const reason =
      "en: the search engine refused the analysis definition: illegal_argument_exception: Unknown tokenizer type [nori_tokenizer]";

    mockUpdatePlatformSearchSettings.mockRejectedValueOnce(
      new ConnectError(reason, Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: {
            fieldViolations: [{ field: "locale_analyses[0].analysis" }],
          },
        },
      ])
    );

    await expect(
      updatePlatformSearchSettings(
        {
          ...input,
          localeAnalyses: [{ definition: "{}", locale: "en", mode: "replace" }],
        },
        3n,
        "en"
      )
    ).resolves.toEqual({
      fieldErrors: { analysis: "Please check the information you entered." },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  // An Auditor reads the settings with the service credential like anyone
  // else, and the API refuses its save.
  it("says the operator may not save when the API refuses their role", async () => {
    mockUpdatePlatformSearchSettings.mockRejectedValueOnce(
      new ConnectError("permission denied", Code.PermissionDenied)
    );

    const result = await updatePlatformSearchSettings(
      {
        ...input,
        localeAnalyses: [{ definition: "{}", locale: "en", mode: "replace" }],
      },
      3n,
      "en"
    );

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });
});

describe("testPlatformSearchConnection", () => {
  it("reports the engine, its version, and its plugins when the test passed", async () => {
    mockTestPlatformSearchConnection.mockResolvedValueOnce({
      plugins: ["analysis-icu", "analysis-nori"],
      pluginsListed: true,
      product: "OpenSearch",
      reason: "",
      succeeded: true,
      version: "3.2.0",
    });

    await expect(testPlatformSearchConnection(input, "en")).resolves.toEqual({
      ok: true,
      result: {
        failure: "",
        plugins: ["analysis-icu", "analysis-nori"],
        pluginsListed: true,
        product: "OpenSearch",
        succeeded: true,
        version: "3.2.0",
      },
    });
    expect(mockTestPlatformSearchConnection).toHaveBeenCalledWith(
      {
        engine: 2,
        password: "",
        passwordUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
        url: "https://search.example.com",
        username: "publira",
      },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
  });

  it("passes an engine that has no plugins", async () => {
    mockTestPlatformSearchConnection.mockResolvedValueOnce({
      plugins: [],
      pluginsListed: true,
      product: "Elasticsearch",
      reason: "",
      succeeded: true,
      version: "9.5.5",
    });

    await expect(testPlatformSearchConnection(input, "en")).resolves.toEqual({
      ok: true,
      result: {
        failure: "",
        plugins: [],
        pluginsListed: true,
        product: "Elasticsearch",
        succeeded: true,
        version: "9.5.5",
      },
    });
  });

  it("words an engine that did not answer by its reason", async () => {
    mockTestPlatformSearchConnection.mockResolvedValueOnce({
      plugins: [],
      pluginsListed: false,
      product: "",
      reason: "SEARCH_TEST_UNREACHABLE",
      succeeded: false,
      version: "",
    });

    const result = await testPlatformSearchConnection(input, "en");

    expect(result.ok && result.result.failure).toMatch(/^Connection failed/u);
  });

  it("falls back to the unknown wording for a reason this console does not know", async () => {
    mockTestPlatformSearchConnection.mockResolvedValueOnce({
      plugins: [],
      pluginsListed: false,
      product: "",
      reason: "SEARCH_TEST_SOMETHING_NEW",
      succeeded: false,
      version: "",
    });

    const result = await testPlatformSearchConnection(input, "en");

    expect(result.ok && result.result.failure).toBe(
      "The test failed for a reason Publira doesn't recognize."
    );
  });

  it("reports a test the API refused to run", async () => {
    mockTestPlatformSearchConnection.mockRejectedValueOnce(
      new ConnectError(
        "the sql engine connects to nothing beside the database, so there is nothing to test",
        Code.InvalidArgument
      )
    );

    await expect(
      testPlatformSearchConnection({ ...input, engine: "sql" }, "en")
    ).resolves.toEqual({
      message: "The submitted values are invalid. Check them and try again.",
      ok: false,
    });
  });

  it("rethrows an error it cannot classify", async () => {
    const error = new ConnectError("boom", Code.Internal);
    mockTestPlatformSearchConnection.mockRejectedValueOnce(error);

    await expect(testPlatformSearchConnection(input, "en")).rejects.toBe(error);
  });
});

describe("searchTestFailureMessage", () => {
  it.each([
    ["SEARCH_TEST_UNREACHABLE", /^Connection failed/u],
    ["SEARCH_TEST_UNAUTHORIZED", /^Authentication failed/u],
    ["SEARCH_TEST_NOT_A_SEARCH_ENGINE", /not a search engine/u],
    ["SEARCH_TEST_WRONG_PRODUCT", /isn't the one selected/u],
    ["SEARCH_TEST_PLUGIN_MISSING", /was missing analysis-kuromoji/u],
  ])("words %s for the audit log", async (reason, wording) => {
    await expect(searchTestFailureMessage(reason, "en")).resolves.toMatch(
      wording
    );
  });

  it("answers undefined for a reason it does not know", async () => {
    await expect(
      searchTestFailureMessage("STORAGE_TEST_TIMEOUT", "en")
    ).resolves.toBeUndefined();
  });
});
