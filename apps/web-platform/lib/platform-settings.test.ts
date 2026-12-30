import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { HelpLinkMode } from "@publira/api-client/platform/settings";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as PlatformSettings from "./platform-settings";

const {
  mockCacheLife,
  mockCacheTag,
  mockCheckSetupStatusApi,
  mockGetLocale,
  mockGetPlatformSettingsApi,
  mockResolveAccessToken,
  mockUpdatePlatformSettingsApi,
  mockVerifyPlatformSession,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCheckSetupStatusApi: vi.fn(),
  mockGetLocale: vi.fn(),
  mockGetPlatformSettingsApi: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockUpdatePlatformSettingsApi: vi.fn(),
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
}));

vi.mock("./api-client", () => ({
  SHARED_READ_CACHE_LIFE: "minutes",
  apiClient: {
    settings: {
      getPlatformSettings: mockGetPlatformSettingsApi,
      updatePlatformSettings: mockUpdatePlatformSettingsApi,
    },
    setup: {
      checkSetupStatus: mockCheckSetupStatusApi,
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
  resolveAccessToken: mockResolveAccessToken,
}));

/**
 * `revision` is an int64, so it arrives as a `bigint`. A save states the
 * revision its read answered, and the write moves the row on to the next one.
 */
const storedRevision = 3n;
const savedRevision = 4n;

/** A stored settings row in USD, locked or not. */
const stored = (defaultCurrencyLocked: boolean) => ({
  settings: {
    defaultCurrencyLocked,
    defaultCurrency: "USD",
    defaultLocale: "ja",
    defaultTimezone: "Asia/Tokyo",
    revision: storedRevision,
  },
});

describe("platform-settings", () => {
  beforeEach(() => {
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("session-token");
    mockGetLocale.mockResolvedValue("en");
    mockVerifyPlatformSession.mockResolvedValue({
      name: "Admin",
      publicId: "usr_1",
      role: "platform_super_admin",
    });
  });

  it("returns the saved Help link policy with the settings", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "en",
        defaultTimezone: "UTC",
        helpLinkPolicy: {
          customBaseUrl: "https://docs.example.com/fork",
          mode: HelpLinkMode.CUSTOM,
        },
      },
    });

    const { getPlatformSettings } = await import("./platform-settings");

    await expect(getPlatformSettings()).resolves.toMatchObject({
      helpLinkPolicy: {
        customBaseUrl: "https://docs.example.com/fork",
        mode: "custom",
      },
      ok: true,
    });
  });

  it("leaves the Help link policy out when the response carries none it knows", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "en",
        defaultTimezone: "UTC",
        helpLinkPolicy: { customBaseUrl: "", mode: HelpLinkMode.UNSPECIFIED },
      },
    });

    const { getPlatformSettings } = await import("./platform-settings");

    const result = await getPlatformSettings();

    expect(result.ok).toBe(true);
    expect(result.ok && result.helpLinkPolicy).toBeUndefined();
  });

  it("returns the default time zone, locale, and currency when loading succeeds", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "JPY",
        defaultCurrencyLocked: true,
        defaultLocale: "en",
        defaultTimezone: "America/Los_Angeles",
      },
    });

    const { getPlatformSettings } = await import("./platform-settings");

    const result = await getPlatformSettings();

    expect(result).toEqual({
      defaultCurrency: "JPY",
      defaultCurrencyLocked: true,
      defaultLocale: "en",
      defaultTimezone: "America/Los_Angeles",
      ok: true,
    });
    expect(mockGetPlatformSettingsApi).toHaveBeenCalledWith(
      {},
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith("platform:settings");
    // Refreshed after a minute: `publiractl platform set` writes the row
    // straight to Postgres, which clears no tag here.
    expect(mockCacheLife).toHaveBeenCalledWith("minutes");
  });

  it("leaves the API uncalled when the session is rejected", async () => {
    mockVerifyPlatformSession.mockRejectedValue(
      new Error("NEXT_REDIRECT:/login")
    );

    const { getPlatformDisplayTimeZone, getPlatformSettings } =
      await import("./platform-settings");

    await expect(getPlatformSettings()).rejects.toThrow(/NEXT_REDIRECT/u);
    await expect(getPlatformDisplayTimeZone()).rejects.toThrow(
      /NEXT_REDIRECT/u
    );
    expect(mockGetPlatformSettingsApi).not.toHaveBeenCalled();
  });

  it("words a failed read in the operator's locale, so ja is Japanese", async () => {
    mockGetLocale.mockResolvedValue("ja");
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "JPY",
        defaultLocale: "fr",
        defaultTimezone: "UTC",
      },
    });

    const { getPlatformSettings } = await import("./platform-settings");

    const result = await getPlatformSettings();

    expect(result).toEqual({
      defaultTimezone: "UTC",
      message:
        "プラットフォーム設定の取得に失敗しました。時間をおいて再試行してください。",
      ok: false,
    });
  });

  it("reports a failed read without naming a saved locale", async () => {
    mockGetPlatformSettingsApi.mockRejectedValueOnce(
      new ConnectError("platform api unavailable", Code.Unavailable)
    );

    const { getPlatformSettings } = await import("./platform-settings");

    const result = await getPlatformSettings();

    expect(result.ok).toBe(false);
    expect(result.defaultTimezone).toBe("UTC");
    expect(result).not.toHaveProperty("defaultLocale");
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetPlatformSettingsApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getPlatformSettings } = await import("./platform-settings");

    await expect(getPlatformSettings()).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("treats a settings row with no currency as a failed read", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "",
        defaultLocale: "en",
        defaultTimezone: "UTC",
      },
    });

    const { getPlatformSettings } = await import("./platform-settings");

    const result = await getPlatformSettings();

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("defaultCurrency");
  });

  it("treats a locale this build does not serve as a failed read", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "JPY",
        defaultLocale: "fr",
        defaultTimezone: "UTC",
      },
    });

    const { getPlatformSettings } = await import("./platform-settings");

    const result = await getPlatformSettings();

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("defaultLocale");
  });

  it("does not fall back to the host time zone when loading the display time zone fails", async () => {
    mockGetPlatformSettingsApi.mockRejectedValueOnce(
      new ConnectError("platform api unavailable", Code.Unavailable)
    );

    const { getPlatformDisplayTimeZone } = await import("./platform-settings");

    expect(await getPlatformDisplayTimeZone()).toBe("UTC");
  });

  it("reads the display time zone with the service credential", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: { defaultLocale: "en", defaultTimezone: "Asia/Tokyo" },
    });

    const { getPlatformDisplayTimeZone } = await import("./platform-settings");

    await expect(getPlatformDisplayTimeZone()).resolves.toBe("Asia/Tokyo");
    expect(mockGetPlatformSettingsApi).toHaveBeenCalledWith(
      {},
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith("platform:settings");
  });

  it("returns the saved default time zone when updating succeeds", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "en",
        defaultTimezone: "UTC",
        revision: storedRevision,
      },
    });
    mockUpdatePlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "en",
        defaultTimezone: "Europe/Paris",
        revision: savedRevision,
      },
    });

    const { updatePlatformDefaultTimezone } =
      await import("./platform-settings");

    const result = await updatePlatformDefaultTimezone("Europe/Paris", "en");

    expect(result).toEqual({ defaultTimezone: "Europe/Paris", ok: true });
    // `default_locale` is required, so a zone-only save reads the stored
    // language back and sends it along. Posting back the value the screen holds
    // would revert a language saved from another session. The revision that
    // read answered goes with it, so the server refuses the save outright if
    // the language moved on again in between.
    expect(mockUpdatePlatformSettingsApi).toHaveBeenCalledWith(
      {
        defaultLocale: "en",
        defaultTimezone: "Europe/Paris",
        expectedRevision: storedRevision,
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("asks for a reload when the server refuses a time zone save as stale", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "en",
        defaultTimezone: "UTC",
        revision: storedRevision,
      },
    });
    mockUpdatePlatformSettingsApi.mockRejectedValueOnce(
      new ConnectError(
        "platform settings have changed since they were read",
        Code.FailedPrecondition
      )
    );

    const { updatePlatformDefaultTimezone } =
      await import("./platform-settings");

    const result = await updatePlatformDefaultTimezone("Europe/Paris", "en");

    expect(result).toEqual({
      message:
        "Another session changed the platform settings, so nothing was saved. Reload the screen and try again.",
      ok: false,
    });
  });

  it("saves nothing when the read before a time zone save fails", async () => {
    mockGetPlatformSettingsApi.mockRejectedValueOnce(
      new ConnectError("platform api unavailable", Code.Unavailable)
    );

    const { updatePlatformDefaultTimezone } =
      await import("./platform-settings");

    const result = await updatePlatformDefaultTimezone("Europe/Paris", "en");

    expect(result.ok).toBe(false);
    expect(mockUpdatePlatformSettingsApi).not.toHaveBeenCalled();
  });

  it("words a refused time zone from the catalog", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "ja",
        defaultTimezone: "UTC",
        revision: storedRevision,
      },
    });
    mockUpdatePlatformSettingsApi.mockRejectedValueOnce(
      new ConnectError(
        "default_timezone must be a valid IANA time zone name",
        Code.InvalidArgument,
        undefined,
        [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: "default_timezone" }] },
          },
        ]
      )
    );

    const { updatePlatformDefaultTimezone } =
      await import("./platform-settings");

    const result = await updatePlatformDefaultTimezone("Asia/Nowhere", "en");

    expect(result).toEqual({
      message: "Select a valid time zone.",
      ok: false,
    });
  });

  it("returns a shared error message when permission is denied", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "ja",
        defaultTimezone: "UTC",
        revision: storedRevision,
      },
    });
    mockUpdatePlatformSettingsApi.mockRejectedValueOnce(
      new ConnectError("platform owner required", Code.PermissionDenied)
    );

    const { updatePlatformDefaultTimezone } =
      await import("./platform-settings");

    const result = await updatePlatformDefaultTimezone("Europe/Paris", "en");

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });

  it("reloads and sends the current time zone when updating the default locale", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "ja",
        defaultTimezone: "Europe/Paris",
        revision: storedRevision,
      },
    });
    mockUpdatePlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "en",
        defaultTimezone: "Europe/Paris",
        revision: savedRevision,
      },
    });

    const { updatePlatformDefaultLocale } = await import("./platform-settings");

    const result = await updatePlatformDefaultLocale("en", "en");

    expect(result).toEqual({ defaultLocale: "en", ok: true });
    // The server's current value is sent rather than the one the screen holds,
    // so a time zone saved in another session is not rolled back, and the
    // revision it came with lets the server refuse the save if it moved again.
    // No currency at all: the API keeps the stored one when a save names none.
    expect(mockUpdatePlatformSettingsApi).toHaveBeenCalledWith(
      {
        defaultLocale: "en",
        defaultTimezone: "Europe/Paris",
        expectedRevision: storedRevision,
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("asks for a reload when the server refuses a default locale save as stale", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "ja",
        defaultTimezone: "Europe/Paris",
        revision: storedRevision,
      },
    });
    mockUpdatePlatformSettingsApi.mockRejectedValueOnce(
      new ConnectError(
        "platform settings have changed since they were read",
        Code.FailedPrecondition
      )
    );

    const { updatePlatformDefaultLocale } = await import("./platform-settings");

    const result = await updatePlatformDefaultLocale("en", "en");

    expect(result).toEqual({
      message:
        "Another session changed the platform settings, so nothing was saved. Reload the screen and try again.",
      ok: false,
    });
  });

  it("does not save when reading before a default locale update fails", async () => {
    mockGetPlatformSettingsApi.mockRejectedValueOnce(
      new ConnectError("platform api unavailable", Code.Unavailable)
    );

    const { updatePlatformDefaultLocale } = await import("./platform-settings");

    const result = await updatePlatformDefaultLocale("en", "en");

    expect(result.ok).toBe(false);
    expect(mockUpdatePlatformSettingsApi).not.toHaveBeenCalled();
  });

  it("returns a shared error message when updating the default locale fails", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "ja",
        defaultTimezone: "UTC",
        revision: storedRevision,
      },
    });
    mockUpdatePlatformSettingsApi.mockRejectedValueOnce(
      new ConnectError(
        "default_locale must be a supported locale",
        Code.InvalidArgument,
        undefined,
        [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: "default_locale" }] },
          },
        ]
      )
    );

    const { updatePlatformDefaultLocale } = await import("./platform-settings");

    const result = await updatePlatformDefaultLocale("en", "en");

    expect(result).toEqual({
      message: "Select a language.",
      ok: false,
    });
  });

  it("reports a default locale save whose response names no language it can read as failed", async () => {
    mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(false));
    mockUpdatePlatformSettingsApi.mockResolvedValueOnce({
      settings: {
        defaultCurrency: "USD",
        defaultLocale: "fr",
        defaultTimezone: "Asia/Tokyo",
        revision: savedRevision,
      },
    });

    const { updatePlatformDefaultLocale } = await import("./platform-settings");

    const result = await updatePlatformDefaultLocale("en", "en");

    expect(result).toEqual({
      message: "Could not save the default language. Please try again later.",
      ok: false,
    });
  });

  it("does not save the default locale when there is no session", async () => {
    mockResolveAccessToken.mockResolvedValue("");

    const { updatePlatformDefaultLocale } = await import("./platform-settings");

    const result = await updatePlatformDefaultLocale("en", "en");

    expect(result).toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
    expect(mockGetPlatformSettingsApi).not.toHaveBeenCalled();
    expect(mockUpdatePlatformSettingsApi).not.toHaveBeenCalled();
  });

  describe.each<{
    message: string;
    name: string;
    save: (settings: typeof PlatformSettings) => Promise<{ ok: boolean }>;
  }>([
    {
      message: "Could not save the default time zone. Please try again later.",
      name: "time zone",
      save: (settings) =>
        settings.updatePlatformDefaultTimezone("Europe/Paris", "en"),
    },
    {
      message: "Could not save the default language. Please try again later.",
      name: "language",
      save: (settings) => settings.updatePlatformDefaultLocale("en", "en"),
    },
    {
      message: "Could not save the default currency. Please try again later.",
      name: "currency",
      save: (settings) => settings.updatePlatformDefaultCurrency("JPY", "en"),
    },
    {
      message: "Could not save the Help links setting. Please try again later.",
      name: "Help links",
      save: (settings) =>
        settings.updatePlatformHelpLinkPolicy(
          { customBaseUrl: "", mode: "official" },
          "en"
        ),
    },
  ])("the $name save", ({ message, save }) => {
    it.each([
      { change: { revision: 0n }, reason: "carry no revision" },
      { change: { defaultTimezone: "" }, reason: "name no time zone" },
      { change: { defaultLocale: "" }, reason: "name no language" },
      { change: { defaultCurrency: "" }, reason: "name no currency" },
      {
        change: { defaultLocale: "fr" },
        reason: "name a language this build does not serve",
      },
    ])(
      "writes nothing when the stored settings $reason",
      async ({ change }) => {
        mockGetPlatformSettingsApi.mockResolvedValueOnce({
          settings: { ...stored(false).settings, ...change },
        });

        const result = await save(await import("./platform-settings"));

        expect(result).toEqual({ message, ok: false });
        expect(mockUpdatePlatformSettingsApi).not.toHaveBeenCalled();
      }
    );
  });

  describe("updatePlatformDefaultCurrency", () => {
    it("sends the currency with the stored locale, time zone, and revision", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(false));
      mockUpdatePlatformSettingsApi.mockResolvedValueOnce({
        settings: {
          defaultCurrency: "JPY",
          defaultLocale: "ja",
          defaultTimezone: "Asia/Tokyo",
          revision: savedRevision,
        },
      });

      const { updatePlatformDefaultCurrency } =
        await import("./platform-settings");

      const result = await updatePlatformDefaultCurrency("JPY", "en");

      expect(result).toEqual({ defaultCurrency: "JPY", ok: true });
      expect(mockUpdatePlatformSettingsApi).toHaveBeenCalledWith(
        {
          defaultCurrency: "JPY",
          defaultLocale: "ja",
          defaultTimezone: "Asia/Tokyo",
          expectedRevision: storedRevision,
        },
        { headers: { Authorization: "Bearer session-token" } }
      );
    });

    it("says why without calling the API when the stored currency is locked", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(true));

      const { updatePlatformDefaultCurrency } =
        await import("./platform-settings");

      const result = await updatePlatformDefaultCurrency("JPY", "en");

      expect(result).toEqual({
        message:
          "The default currency cannot change now that a tenant that sells in it has a purchase, since every price and sale of that tenant is an amount in it.",
        ok: false,
      });
      expect(mockUpdatePlatformSettingsApi).not.toHaveBeenCalled();
    });

    it("saves the stored currency again while it is locked", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(true));
      mockUpdatePlatformSettingsApi.mockResolvedValueOnce({
        settings: { ...stored(true).settings, revision: savedRevision },
      });

      const { updatePlatformDefaultCurrency } =
        await import("./platform-settings");

      const result = await updatePlatformDefaultCurrency("USD", "en");

      expect(result).toEqual({ defaultCurrency: "USD", ok: true });
      expect(mockUpdatePlatformSettingsApi).toHaveBeenCalledWith(
        {
          defaultCurrency: "USD",
          defaultLocale: "ja",
          defaultTimezone: "Asia/Tokyo",
          expectedRevision: storedRevision,
        },
        { headers: { Authorization: "Bearer session-token" } }
      );
    });

    it("calls no API when there is no session", async () => {
      mockResolveAccessToken.mockResolvedValue("");

      const { updatePlatformDefaultCurrency } =
        await import("./platform-settings");

      const result = await updatePlatformDefaultCurrency("JPY", "en");

      expect(result).toEqual({
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      });
      expect(mockGetPlatformSettingsApi).not.toHaveBeenCalled();
      expect(mockUpdatePlatformSettingsApi).not.toHaveBeenCalled();
    });

    it("asks for a reload when the server refuses the save", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(false));
      mockUpdatePlatformSettingsApi.mockRejectedValueOnce(
        new ConnectError(
          "the default currency cannot change while a tenant that sells in it has a purchase",
          Code.FailedPrecondition
        )
      );

      const { updatePlatformDefaultCurrency } =
        await import("./platform-settings");

      const result = await updatePlatformDefaultCurrency("JPY", "en");

      expect(result).toEqual({
        message:
          "The platform settings changed, or a tenant that sells in the default currency had a purchase, after this screen was opened, so nothing was saved. Reload the screen and try again.",
        ok: false,
      });
    });

    it("words a currency lock reason from the catalog", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(false));
      mockUpdatePlatformSettingsApi.mockRejectedValueOnce(
        new ConnectError(
          "default currency locked",
          Code.FailedPrecondition,
          undefined,
          [
            {
              desc: ErrorInfoSchema,
              value: {
                domain: "publira",
                reason: RPC_ERROR_REASON.defaultCurrencyLocked,
              },
            },
          ]
        )
      );

      const { updatePlatformDefaultCurrency } =
        await import("./platform-settings");

      const result = await updatePlatformDefaultCurrency("JPY", "en");

      expect(result).toEqual({
        message:
          "The default currency cannot change now that a tenant that sells in it has a purchase, since every price and sale of that tenant is an amount in it.",
        ok: false,
      });
    });

    it("words a code the server does not know from the catalog", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(false));
      mockUpdatePlatformSettingsApi.mockRejectedValueOnce(
        new ConnectError(
          "default_currency must be an ISO 4217 currency code",
          Code.InvalidArgument,
          undefined,
          [
            {
              desc: BadRequestSchema,
              value: { fieldViolations: [{ field: "default_currency" }] },
            },
          ]
        )
      );

      const { updatePlatformDefaultCurrency } =
        await import("./platform-settings");

      const result = await updatePlatformDefaultCurrency("VES", "en");

      expect(result).toEqual({
        message:
          "The API does not recognize this currency. Choose another one.",
        ok: false,
      });
    });

    it("saves nothing when the read before the save fails", async () => {
      mockGetPlatformSettingsApi.mockRejectedValueOnce(
        new ConnectError("platform api unavailable", Code.Unavailable)
      );

      const { updatePlatformDefaultCurrency } =
        await import("./platform-settings");

      const result = await updatePlatformDefaultCurrency("JPY", "en");

      expect(result.ok).toBe(false);
      expect(mockUpdatePlatformSettingsApi).not.toHaveBeenCalled();
    });
  });

  describe("getPlatformCurrencyForSetup", () => {
    it("reads the stored currency and its lock without a session", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce({
        settings: {
          defaultCurrency: "JPY",
          defaultCurrencyLocked: true,
          defaultLocale: "en",
          defaultTimezone: "UTC",
        },
      });

      const { getPlatformCurrencyForSetup } =
        await import("./platform-settings");

      await expect(getPlatformCurrencyForSetup()).resolves.toEqual({
        defaultCurrency: "JPY",
        defaultCurrencyLocked: true,
        state: "saved",
      });
      expect(mockVerifyPlatformSession).not.toHaveBeenCalled();
      expect(mockGetPlatformSettingsApi).toHaveBeenCalledWith(
        {},
        { headers: { Authorization: "Bearer service-token" } }
      );
      expect(mockCheckSetupStatusApi).not.toHaveBeenCalled();
      expect(mockCacheTag).toHaveBeenCalledWith("platform:settings");
    });

    it("answers that nothing is saved when the platform has no settings row", async () => {
      mockGetPlatformSettingsApi.mockRejectedValueOnce(
        new ConnectError("failed to read platform settings", Code.Internal)
      );
      mockCheckSetupStatusApi.mockResolvedValueOnce({
        defaultLocale: "",
        setupCompleted: false,
      });

      const { getPlatformCurrencyForSetup } =
        await import("./platform-settings");

      await expect(getPlatformCurrencyForSetup()).resolves.toEqual({
        state: "none",
      });
    });

    it("reports a failed read when settings are saved but cannot be read", async () => {
      mockGetPlatformSettingsApi.mockRejectedValueOnce(
        new ConnectError("platform api unavailable", Code.Unavailable)
      );
      mockCheckSetupStatusApi.mockResolvedValueOnce({
        defaultLocale: "en",
        setupCompleted: false,
      });

      const { getPlatformCurrencyForSetup } =
        await import("./platform-settings");

      await expect(getPlatformCurrencyForSetup()).resolves.toEqual({
        state: "failed",
      });
    });

    it("reports a failed read when neither read answers", async () => {
      mockGetPlatformSettingsApi.mockRejectedValueOnce(
        new ConnectError("platform api unavailable", Code.Unavailable)
      );
      mockCheckSetupStatusApi.mockRejectedValueOnce(
        new ConnectError("platform api unavailable", Code.Unavailable)
      );

      const { getPlatformCurrencyForSetup } =
        await import("./platform-settings");

      await expect(getPlatformCurrencyForSetup()).resolves.toEqual({
        state: "failed",
      });
    });
  });

  describe("updatePlatformHelpLinkPolicy", () => {
    it("sends the policy with the stored locale, time zone, and revision", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(false));
      mockUpdatePlatformSettingsApi.mockResolvedValueOnce({
        settings: {
          defaultCurrency: "USD",
          defaultLocale: "ja",
          defaultTimezone: "Asia/Tokyo",
          helpLinkPolicy: { customBaseUrl: "/help", mode: HelpLinkMode.CUSTOM },
          revision: savedRevision,
        },
      });

      const { updatePlatformHelpLinkPolicy } =
        await import("./platform-settings");

      const result = await updatePlatformHelpLinkPolicy(
        { customBaseUrl: "/help", mode: "custom" },
        "en"
      );

      expect(result).toEqual({
        helpLinkPolicy: { customBaseUrl: "/help", mode: "custom" },
        ok: true,
      });
      // No currency: the API keeps the stored one when a save names none.
      expect(mockUpdatePlatformSettingsApi).toHaveBeenCalledWith(
        {
          defaultLocale: "ja",
          defaultTimezone: "Asia/Tokyo",
          expectedRevision: storedRevision,
          helpLinkPolicy: {
            customBaseUrl: "/help",
            mode: HelpLinkMode.CUSTOM,
          },
        },
        { headers: { Authorization: "Bearer session-token" } }
      );
    });

    it("sends no base with a mode other than Custom URL", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(false));
      mockUpdatePlatformSettingsApi.mockResolvedValueOnce({
        settings: {
          helpLinkPolicy: { customBaseUrl: "", mode: HelpLinkMode.DISABLED },
        },
      });

      const { updatePlatformHelpLinkPolicy } =
        await import("./platform-settings");

      await expect(
        updatePlatformHelpLinkPolicy(
          { customBaseUrl: "/help", mode: "disabled" },
          "en"
        )
      ).resolves.toEqual({
        helpLinkPolicy: { customBaseUrl: "", mode: "disabled" },
        ok: true,
      });
      expect(mockUpdatePlatformSettingsApi).toHaveBeenCalledWith(
        expect.objectContaining({
          helpLinkPolicy: { customBaseUrl: "", mode: HelpLinkMode.DISABLED },
        }),
        expect.anything()
      );
    });

    it("reports a save whose response carries no policy as failed", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(false));
      mockUpdatePlatformSettingsApi.mockResolvedValueOnce({
        settings: {
          defaultCurrency: "USD",
          defaultLocale: "ja",
          defaultTimezone: "Asia/Tokyo",
          revision: savedRevision,
        },
      });

      const { updatePlatformHelpLinkPolicy } =
        await import("./platform-settings");

      await expect(
        updatePlatformHelpLinkPolicy(
          { customBaseUrl: "", mode: "disabled" },
          "en"
        )
      ).resolves.toEqual({
        message:
          "Could not save the Help links setting. Please try again later.",
        ok: false,
      });
    });

    it("places a refused base beside its field", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(false));
      mockUpdatePlatformSettingsApi.mockRejectedValueOnce(
        new ConnectError(
          "invalid help link base",
          Code.InvalidArgument,
          undefined,
          [
            {
              desc: BadRequestSchema,
              value: {
                fieldViolations: [
                  { field: "help_link_policy.custom_base_url" },
                ],
              },
            },
          ]
        )
      );

      const { updatePlatformHelpLinkPolicy } =
        await import("./platform-settings");

      const message =
        "Enter an absolute HTTP or HTTPS URL, or a path on this host such as /help, without a user name, a password, a query, or a fragment.";

      await expect(
        updatePlatformHelpLinkPolicy(
          { customBaseUrl: "https://docs.example.com:bad", mode: "custom" },
          "en"
        )
      ).resolves.toEqual({ customBaseUrlError: message, ok: false, message });
    });

    it("asks for a reload when the server refuses the save as stale", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce(stored(false));
      mockUpdatePlatformSettingsApi.mockRejectedValueOnce(
        new ConnectError("revision mismatch", Code.FailedPrecondition)
      );

      const { updatePlatformHelpLinkPolicy } =
        await import("./platform-settings");

      await expect(
        updatePlatformHelpLinkPolicy(
          { customBaseUrl: "", mode: "official" },
          "en"
        )
      ).resolves.toEqual({
        message:
          "Another session changed the platform settings, so nothing was saved. Reload the screen and try again.",
        ok: false,
      });
    });

    it("saves nothing when the read before the save fails", async () => {
      mockGetPlatformSettingsApi.mockResolvedValueOnce({ settings: undefined });

      const { updatePlatformHelpLinkPolicy } =
        await import("./platform-settings");

      await expect(
        updatePlatformHelpLinkPolicy(
          { customBaseUrl: "", mode: "official" },
          "en"
        )
      ).resolves.toMatchObject({ ok: false });
      expect(mockUpdatePlatformSettingsApi).not.toHaveBeenCalled();
    });
  });

  describe("getPlatformHelpLinkPolicyForSetup", () => {
    it("reads the stored policy without a session", async () => {
      mockCheckSetupStatusApi.mockResolvedValueOnce({
        defaultLocale: "en",
        helpLinkPolicy: { customBaseUrl: "", mode: HelpLinkMode.DISABLED },
        setupCompleted: false,
      });

      const { getPlatformHelpLinkPolicyForSetup } =
        await import("./platform-settings");

      await expect(getPlatformHelpLinkPolicyForSetup()).resolves.toEqual({
        helpLinkPolicy: { customBaseUrl: "", mode: "disabled" },
        state: "saved",
      });
      expect(mockVerifyPlatformSession).not.toHaveBeenCalled();
      expect(mockCacheTag).toHaveBeenCalledWith("platform:settings");
    });

    it("answers that nothing is saved when the platform has no settings row", async () => {
      mockCheckSetupStatusApi.mockResolvedValueOnce({
        defaultLocale: "",
        setupCompleted: false,
      });

      const { getPlatformHelpLinkPolicyForSetup } =
        await import("./platform-settings");

      await expect(getPlatformHelpLinkPolicyForSetup()).resolves.toEqual({
        state: "none",
      });
    });

    it("reports a failed read when settings are saved but carry no policy", async () => {
      mockCheckSetupStatusApi.mockResolvedValueOnce({
        defaultLocale: "en",
        setupCompleted: false,
      });

      const { getPlatformHelpLinkPolicyForSetup } =
        await import("./platform-settings");

      await expect(getPlatformHelpLinkPolicyForSetup()).resolves.toEqual({
        state: "failed",
      });
    });

    it("reports a failed read when the status cannot be read", async () => {
      mockCheckSetupStatusApi.mockRejectedValueOnce(
        new ConnectError("platform api unavailable", Code.Unavailable)
      );

      const { getPlatformHelpLinkPolicyForSetup } =
        await import("./platform-settings");

      await expect(getPlatformHelpLinkPolicyForSetup()).resolves.toEqual({
        state: "failed",
      });
    });
  });
});
