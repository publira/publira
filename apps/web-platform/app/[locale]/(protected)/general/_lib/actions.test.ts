import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as LocaleModule from "#lib/locale";

const {
  mockAssertSameOrigin,
  mockGetPlatformLocale,
  mockResolveAccessToken,
  mockUpdatePlatformDefaultCurrency,
  mockUpdatePlatformDefaultLocale,
  mockUpdatePlatformDefaultTimezone,
  mockUpdatePlatformHelpLinkPolicy,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetPlatformLocale: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockUpdatePlatformDefaultCurrency: vi.fn(),
  mockUpdatePlatformDefaultLocale: vi.fn(),
  mockUpdatePlatformDefaultTimezone: vi.fn(),
  mockUpdatePlatformHelpLinkPolicy: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/audit-logs", () => ({
  platformAuditLogsCacheTag: "platform:audit-logs",
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/api-client", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return {
    ...actual,
    getPlatformLocale: mockGetPlatformLocale,
  };
});

vi.mock("#lib/setup-status", () => ({
  platformSetupStatusCacheTag: "platform:setup-status",
}));

vi.mock("#lib/platform-settings", () => ({
  platformSettingsCacheTag: "platform:settings",
  updatePlatformDefaultCurrency: mockUpdatePlatformDefaultCurrency,
  updatePlatformDefaultLocale: mockUpdatePlatformDefaultLocale,
  updatePlatformDefaultTimezone: mockUpdatePlatformDefaultTimezone,
  updatePlatformHelpLinkPolicy: mockUpdatePlatformHelpLinkPolicy,
}));

const timezoneFormData = (defaultTimezone: string): FormData => {
  const formData = new FormData();
  formData.set("default_timezone", defaultTimezone);

  return formData;
};

const localeFormData = (defaultLocale: string): FormData => {
  const formData = new FormData();
  formData.set("default_locale", defaultLocale);

  return formData;
};

const currencyFormData = (defaultCurrency?: string): FormData => {
  const formData = new FormData();

  if (defaultCurrency !== undefined) {
    formData.set("default_currency", defaultCurrency);
  }

  return formData;
};

const helpLinksFormData = (fields: Record<string, string>): FormData => {
  const formData = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

describe("updatePlatformDefaultTimezoneAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    // `withPlatformSessionReauth` resolves the session before the mutation
    // runs; without a token every Action under test would redirect to /login.
    mockResolveAccessToken.mockResolvedValue("session-token");
    mockGetPlatformLocale.mockResolvedValue("en");
  });

  it("saves a valid IANA name and updates cache tags", async () => {
    mockUpdatePlatformDefaultTimezone.mockResolvedValueOnce({
      defaultTimezone: "America/Los_Angeles",
      ok: true,
    });

    const { updatePlatformDefaultTimezoneAction } = await import("./actions");

    const result = await updatePlatformDefaultTimezoneAction(
      null,
      timezoneFormData("America/Los_Angeles")
    );

    expect(result).toEqual({
      defaultTimezone: "America/Los_Angeles",
      message: "Default time zone saved.",
      ok: true,
    });
    expect(mockUpdatePlatformDefaultTimezone).toHaveBeenCalledWith(
      "America/Los_Angeles",
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:settings");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
    expect(mockUpdateTag).not.toHaveBeenCalledWith("platform:setup-status");
  });

  it("saves unlisted aliases accepted by the server", async () => {
    mockUpdatePlatformDefaultTimezone.mockResolvedValueOnce({
      defaultTimezone: "Asia/Calcutta",
      ok: true,
    });

    const { updatePlatformDefaultTimezoneAction } = await import("./actions");

    const result = await updatePlatformDefaultTimezoneAction(
      null,
      timezoneFormData("Asia/Calcutta")
    );

    expect(result).toEqual({
      defaultTimezone: "Asia/Calcutta",
      message: "Default time zone saved.",
      ok: true,
    });
    expect(mockUpdatePlatformDefaultTimezone).toHaveBeenCalledWith(
      "Asia/Calcutta",
      "en"
    );
  });

  it("rejects invalid time zones without a round trip", async () => {
    const { updatePlatformDefaultTimezoneAction } = await import("./actions");

    const result = await updatePlatformDefaultTimezoneAction(
      null,
      timezoneFormData("Asia/Nowhere")
    );

    expect(result).toEqual({
      message: "Select a valid time zone.",
      ok: false,
    });
    expect(mockUpdatePlatformDefaultTimezone).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("rejects offset notation because the server does not accept it", async () => {
    const { updatePlatformDefaultTimezoneAction } = await import("./actions");

    const result = await updatePlatformDefaultTimezoneAction(
      null,
      timezoneFormData("+09:00")
    );

    expect(result).toEqual({
      message: "Select a valid time zone.",
      ok: false,
    });
    expect(mockUpdatePlatformDefaultTimezone).not.toHaveBeenCalled();
  });

  it("asks the user to make a selection when none is selected", async () => {
    const { updatePlatformDefaultTimezoneAction } = await import("./actions");

    const result = await updatePlatformDefaultTimezoneAction(
      null,
      timezoneFormData("")
    );

    expect(result).toEqual({
      message: "Select a time zone.",
      ok: false,
    });
    expect(mockUpdatePlatformDefaultTimezone).not.toHaveBeenCalled();
  });

  it("words the success message in the console locale, so locale=ja is Japanese", async () => {
    mockGetPlatformLocale.mockResolvedValue("ja");
    mockUpdatePlatformDefaultTimezone.mockResolvedValueOnce({
      defaultTimezone: "Europe/Paris",
      ok: true,
    });

    const { updatePlatformDefaultTimezoneAction } = await import("./actions");

    const result = await updatePlatformDefaultTimezoneAction(
      null,
      timezoneFormData("Europe/Paris")
    );

    expect(result).toEqual({
      defaultTimezone: "Europe/Paris",
      message: "既定タイムゾーンを保存しました。",
      ok: true,
    });
  });

  it("does not update cache tags when saving fails", async () => {
    mockUpdatePlatformDefaultTimezone.mockResolvedValueOnce({
      message: "default_timezone must be a valid IANA time zone name",
      ok: false,
    });

    const { updatePlatformDefaultTimezoneAction } = await import("./actions");

    const result = await updatePlatformDefaultTimezoneAction(
      null,
      timezoneFormData("Europe/Paris")
    );

    expect(result).toEqual({
      message: "default_timezone must be a valid IANA time zone name",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updatePlatformDefaultLocaleAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("session-token");
    mockGetPlatformLocale.mockResolvedValue("en");
  });

  it("saves a supported locale and updates cache tags", async () => {
    mockUpdatePlatformDefaultLocale.mockResolvedValueOnce({
      defaultLocale: "en",
      ok: true,
    });

    const { updatePlatformDefaultLocaleAction } = await import("./actions");

    const result = await updatePlatformDefaultLocaleAction(
      null,
      localeFormData("en")
    );

    expect(result).toEqual({
      message: "Default language saved.",
      ok: true,
    });
    expect(mockUpdatePlatformDefaultLocale).toHaveBeenCalledWith("en", "en");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:settings");
    // The sign-in screen reads the saved language through `CheckSetupStatus`.
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:setup-status");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
  });

  it.each(["fr", "ja-JP", ""])(
    "rejects the unsupported %s without a round trip",
    async (defaultLocale) => {
      const { updatePlatformDefaultLocaleAction } = await import("./actions");

      const result = await updatePlatformDefaultLocaleAction(
        null,
        localeFormData(defaultLocale)
      );

      expect(result).toEqual({
        message: "Select a language.",
        ok: false,
      });
      expect(mockUpdatePlatformDefaultLocale).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it("does not update cache tags when saving fails", async () => {
    mockUpdatePlatformDefaultLocale.mockResolvedValueOnce({
      message: "Could not save the default language. Please try again later.",
      ok: false,
    });

    const { updatePlatformDefaultLocaleAction } = await import("./actions");

    const result = await updatePlatformDefaultLocaleAction(
      null,
      localeFormData("en")
    );

    expect(result).toEqual({
      message: "Could not save the default language. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updatePlatformDefaultCurrencyAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("session-token");
    mockGetPlatformLocale.mockResolvedValue("en");
  });

  it("saves the chosen currency and updates cache tags", async () => {
    mockUpdatePlatformDefaultCurrency.mockResolvedValueOnce({
      defaultCurrency: "EUR",
      ok: true,
    });

    const { updatePlatformDefaultCurrencyAction } = await import("./actions");

    const result = await updatePlatformDefaultCurrencyAction(
      null,
      currencyFormData("EUR")
    );

    expect(result).toEqual({
      message: "Default currency saved.",
      ok: true,
    });
    expect(mockUpdatePlatformDefaultCurrency).toHaveBeenCalledWith("EUR", "en");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:settings");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
  });

  it.each([
    ["no currency at all", undefined],
    ["an empty choice", ""],
    ["something that is not a code", "dollars"],
  ])("refuses %s before calling the API", async (_case, value) => {
    const { updatePlatformDefaultCurrencyAction } = await import("./actions");

    const result = await updatePlatformDefaultCurrencyAction(
      null,
      currencyFormData(value)
    );

    expect(result).toEqual({
      message: "Select a currency.",
      ok: false,
    });
    expect(mockUpdatePlatformDefaultCurrency).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("returns the refusal and keeps the cache when the save fails", async () => {
    mockUpdatePlatformDefaultCurrency.mockResolvedValueOnce({
      message: "locked",
      ok: false,
    });

    const { updatePlatformDefaultCurrencyAction } = await import("./actions");

    const result = await updatePlatformDefaultCurrencyAction(
      null,
      currencyFormData("EUR")
    );

    expect(result).toEqual({ message: "locked", ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updatePlatformHelpLinkPolicyAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("session-token");
    mockGetPlatformLocale.mockResolvedValue("en");
  });

  it("saves a custom base and updates cache tags", async () => {
    mockUpdatePlatformHelpLinkPolicy.mockResolvedValueOnce({
      helpLinkPolicy: { customBaseUrl: "/help", mode: "custom" },
      ok: true,
    });

    const { updatePlatformHelpLinkPolicyAction } = await import("./actions");

    const result = await updatePlatformHelpLinkPolicyAction(
      null,
      helpLinksFormData({
        help_link_custom_base_url: " /help ",
        help_link_mode: "custom",
      })
    );

    expect(result).toEqual({ message: "Help links saved.", ok: true });
    expect(mockUpdatePlatformHelpLinkPolicy).toHaveBeenCalledWith(
      { customBaseUrl: "/help", mode: "custom" },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:settings");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
  });

  it("places a base it refuses beside its field without a round trip", async () => {
    const { updatePlatformHelpLinkPolicyAction } = await import("./actions");

    const result = await updatePlatformHelpLinkPolicyAction(
      null,
      helpLinksFormData({
        help_link_custom_base_url: "//docs.example.com",
        help_link_mode: "custom",
      })
    );

    expect(result).toMatchObject({
      fieldErrors: {
        helpLinkCustomBaseUrl:
          "Enter an absolute HTTP or HTTPS URL, or a path on this host such as /help, without a user name, a password, a query, or a fragment.",
      },
      ok: false,
    });
    expect(mockUpdatePlatformHelpLinkPolicy).not.toHaveBeenCalled();
  });

  it("places a base the server refuses beside its field", async () => {
    mockUpdatePlatformHelpLinkPolicy.mockResolvedValueOnce({
      customBaseUrlError: "refused",
      message: "refused",
      ok: false,
    });

    const { updatePlatformHelpLinkPolicyAction } = await import("./actions");

    const result = await updatePlatformHelpLinkPolicyAction(
      null,
      helpLinksFormData({
        help_link_custom_base_url: "https://docs.example.com",
        help_link_mode: "custom",
      })
    );

    expect(result).toEqual({
      fieldErrors: { helpLinkCustomBaseUrl: "refused" },
      message: "refused",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("saves nothing when no mode is posted", async () => {
    const { updatePlatformHelpLinkPolicyAction } = await import("./actions");

    const result = await updatePlatformHelpLinkPolicyAction(
      null,
      helpLinksFormData({})
    );

    expect(result).toEqual({
      message: "Choose where Help links lead.",
      ok: false,
    });
    expect(mockUpdatePlatformHelpLinkPolicy).not.toHaveBeenCalled();
  });
});

describe("the same-origin check", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("session-token");
    mockGetPlatformLocale.mockResolvedValue("en");
  });

  it.each([
    {
      action: "updatePlatformDefaultTimezoneAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformDefaultTimezoneAction(
          null,
          timezoneFormData("America/Los_Angeles")
        ),
    },
    {
      action: "updatePlatformDefaultLocaleAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformDefaultLocaleAction(
          null,
          localeFormData("en")
        ),
    },
    {
      action: "updatePlatformDefaultCurrencyAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformDefaultCurrencyAction(
          null,
          currencyFormData("JPY")
        ),
    },
    {
      action: "updatePlatformHelpLinkPolicyAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformHelpLinkPolicyAction(
          null,
          helpLinksFormData({ help_link_mode: "disabled" })
        ),
    },
  ])(
    "$action refuses a cross-origin submission before saving anything",
    async ({ run }) => {
      mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

      await expect(run(await import("./actions"))).rejects.toThrow("forbidden");
      expect(mockUpdatePlatformDefaultTimezone).not.toHaveBeenCalled();
      expect(mockUpdatePlatformDefaultLocale).not.toHaveBeenCalled();
      expect(mockUpdatePlatformDefaultCurrency).not.toHaveBeenCalled();
      expect(mockUpdatePlatformHelpLinkPolicy).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});
