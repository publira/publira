import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockCreateInitialUser,
  mockGetInitialLocaleCandidate,
  mockLocaleCookie,
  mockRedirect,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreateInitialUser: vi.fn(),
  mockGetInitialLocaleCandidate: vi.fn(),
  mockLocaleCookie: vi.fn<() => string | undefined>(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => {
        const value =
          name === "publira_locale" ? mockLocaleCookie() : undefined;

        return value === undefined ? undefined : { name, value };
      },
    }),
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/setup", () => ({ createInitialUser: mockCreateInitialUser }));

vi.mock("#lib/setup-status", () => ({
  platformSetupStatusCacheTag: "platform:setup-status",
}));

vi.mock("#lib/platform-settings", () => ({
  platformSettingsCacheTag: "platform:settings",
}));

vi.mock("#lib/initial-locale", () => ({
  getInitialLocaleCandidate: mockGetInitialLocaleCandidate,
}));

const setupFormData = (overrides: Record<string, string> = {}): FormData => {
  const fields = {
    confirmPassword: "correct-horse-battery",
    default_currency: "JPY",
    default_locale: "en",
    default_timezone: "America/Los_Angeles",
    email: "admin@example.com",
    name: "Admin User",
    password: "correct-horse-battery",
    ...overrides,
  };

  const formData = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    formData.set(key, value);
  }

  return formData;
};

describe("setupAction", () => {
  beforeEach(() => {
    vi.resetModules();
    // Deliberately not the locale the fixture submits: what gets saved is the
    // operator's pick, and the header only decided which option opened
    // selected.
    mockGetInitialLocaleCandidate.mockResolvedValue("ja");
    mockLocaleCookie.mockReturnValue(undefined);
  });

  it("saves the locale chosen on the form rather than the negotiated one", async () => {
    mockCreateInitialUser.mockResolvedValueOnce({ ok: true });

    const { setupAction } = await import("./actions");

    await expect(setupAction(null, setupFormData())).rejects.toThrow(
      "NEXT_REDIRECT:/login?setup=done"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:setup-status");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:settings");
    expect(mockCreateInitialUser).toHaveBeenCalledWith({
      defaultCurrency: "JPY",
      defaultLocale: "en",
      defaultTimezone: "America/Los_Angeles",
      email: "admin@example.com",
      // The failure copy follows the screen, which renders in the negotiated
      // locale; only `defaultLocale` is the operator's choice.
      locale: "ja",
      name: "Admin User",
      password: "correct-horse-battery",
    });
  });

  it("saves ja when that is what the operator picked", async () => {
    mockGetInitialLocaleCandidate.mockResolvedValue("en");
    mockCreateInitialUser.mockResolvedValueOnce({ ok: true });

    const { setupAction } = await import("./actions");

    await expect(
      setupAction(null, setupFormData({ default_locale: "ja" }))
    ).rejects.toThrow("NEXT_REDIRECT:/login?setup=done");
    expect(mockCreateInitialUser).toHaveBeenCalledWith(
      expect.objectContaining({ defaultLocale: "ja" })
    );
  });

  it("rejects a locale outside the supported list without calling the API", async () => {
    const { setupAction } = await import("./actions");

    const result = await setupAction(
      null,
      setupFormData({ default_locale: "fr" })
    );

    expect(result?.ok).toBe(false);
    expect(mockCreateInitialUser).not.toHaveBeenCalled();
  });

  it("rejects a submission that carries no locale at all", async () => {
    const formData = setupFormData();
    formData.delete("default_locale");

    const { setupAction } = await import("./actions");

    const result = await setupAction(null, formData);

    expect(result?.ok).toBe(false);
    expect(mockCreateInitialUser).not.toHaveBeenCalled();
  });

  it("sends no currency when the locked field posted none", async () => {
    mockCreateInitialUser.mockResolvedValueOnce({ ok: true });
    const formData = setupFormData();
    formData.delete("default_currency");

    const { setupAction } = await import("./actions");

    await expect(setupAction(null, formData)).rejects.toThrow(
      "NEXT_REDIRECT:/login?setup=done"
    );
    expect(mockCreateInitialUser).toHaveBeenCalledWith(
      expect.objectContaining({ defaultCurrency: undefined })
    );
  });

  it("saves the Help links choice posted with the form", async () => {
    mockCreateInitialUser.mockResolvedValueOnce({ ok: true });

    const { setupAction } = await import("./actions");

    await expect(
      setupAction(
        null,
        setupFormData({
          help_link_custom_base_url: "https://docs.example.com",
          help_link_mode: "custom",
        })
      )
    ).rejects.toThrow("NEXT_REDIRECT:/login?setup=done");
    expect(mockCreateInitialUser).toHaveBeenCalledWith(
      expect.objectContaining({
        helpLinkPolicy: {
          customBaseUrl: "https://docs.example.com",
          mode: "custom",
        },
      })
    );
  });

  it("sends no Help links choice when the read-only fields posted none", async () => {
    mockCreateInitialUser.mockResolvedValueOnce({ ok: true });

    const { setupAction } = await import("./actions");

    await expect(setupAction(null, setupFormData())).rejects.toThrow(
      "NEXT_REDIRECT:/login?setup=done"
    );
    expect(mockCreateInitialUser).toHaveBeenCalledWith(
      expect.objectContaining({ helpLinkPolicy: undefined })
    );
  });

  it("places a Help links base it refuses beside its field without calling the API", async () => {
    mockGetInitialLocaleCandidate.mockResolvedValue("en");

    const { setupAction } = await import("./actions");

    const result = await setupAction(
      null,
      setupFormData({ help_link_mode: "custom" })
    );

    expect(result).toMatchObject({
      fieldErrors: {
        helpLinkCustomBaseUrl: "Enter the documentation base address.",
      },
      ok: false,
    });
    expect(mockCreateInitialUser).not.toHaveBeenCalled();
  });

  it("places a refused Help links base beside its field when another field fails too", async () => {
    mockGetInitialLocaleCandidate.mockResolvedValue("en");

    const { setupAction } = await import("./actions");

    const result = await setupAction(
      null,
      setupFormData({
        default_currency: "",
        help_link_custom_base_url: "//docs.example.com",
        help_link_mode: "custom",
      })
    );

    expect(result).toMatchObject({
      fieldErrors: {
        helpLinkCustomBaseUrl: expect.stringMatching(
          /^Enter an absolute HTTP or HTTPS URL/u
        ),
      },
      message: "Select a currency.",
      ok: false,
    });
    expect(mockCreateInitialUser).not.toHaveBeenCalled();
  });

  it("places a Help links base the server refuses beside its field", async () => {
    mockCreateInitialUser.mockResolvedValueOnce({
      alreadyCompleted: false,
      helpLinkCustomBaseUrlError: "refused",
      message: "refused",
      ok: false,
    });

    const { setupAction } = await import("./actions");

    const result = await setupAction(
      null,
      setupFormData({
        help_link_custom_base_url: "https://docs.example.com",
        help_link_mode: "custom",
      })
    );

    expect(result).toEqual({
      fieldErrors: { helpLinkCustomBaseUrl: "refused" },
      message: "refused",
      ok: false,
    });
  });

  it("rejects a currency left unchosen without calling the API", async () => {
    mockGetInitialLocaleCandidate.mockResolvedValue("en");

    const { setupAction } = await import("./actions");

    const result = await setupAction(
      null,
      setupFormData({ default_currency: "" })
    );

    expect(result).toEqual({ message: "Select a currency.", ok: false });
    expect(mockCreateInitialUser).not.toHaveBeenCalled();
  });

  it("saves the time zone chosen on the form", async () => {
    mockCreateInitialUser.mockResolvedValueOnce({ ok: true });

    const { setupAction } = await import("./actions");

    await expect(
      setupAction(null, setupFormData({ default_timezone: "Asia/Tokyo" }))
    ).rejects.toThrow("NEXT_REDIRECT:/login?setup=done");
    expect(mockCreateInitialUser).toHaveBeenCalledWith(
      expect.objectContaining({ defaultTimezone: "Asia/Tokyo" })
    );
  });

  it("rejects a time zone the runtime cannot resolve without calling the API", async () => {
    mockGetInitialLocaleCandidate.mockResolvedValue("en");

    const { setupAction } = await import("./actions");

    const result = await setupAction(
      null,
      setupFormData({ default_timezone: "Mars/Olympus_Mons" })
    );

    expect(result).toEqual({ message: "Select a valid time zone.", ok: false });
    expect(mockCreateInitialUser).not.toHaveBeenCalled();
  });

  it("rejects a submission that carries no time zone at all", async () => {
    mockGetInitialLocaleCandidate.mockResolvedValue("en");
    const formData = setupFormData();
    formData.delete("default_timezone");

    const { setupAction } = await import("./actions");

    const result = await setupAction(null, formData);

    expect(result).toEqual({ message: "Select a time zone.", ok: false });
    expect(mockCreateInitialUser).not.toHaveBeenCalled();
  });

  it("rejects mismatched passwords before saving anything", async () => {
    const { setupAction } = await import("./actions");

    const result = await setupAction(
      null,
      setupFormData({ confirmPassword: "something-else" })
    );

    expect(result?.ok).toBe(false);
    expect(mockCreateInitialUser).not.toHaveBeenCalled();
  });

  it.each([
    [
      "under the minimum",
      "short12",
      "Enter a password of at least 8 characters.",
    ],
    [
      "over the byte limit",
      "a".repeat(73),
      "This password is too long. Enter a shorter one.",
    ],
  ])(
    "rejects a password %s before saving anything",
    async (_case, password, message) => {
      mockLocaleCookie.mockReturnValue("en");
      const { setupAction } = await import("./actions");

      const result = await setupAction(
        null,
        setupFormData({ confirmPassword: password, password })
      );

      expect(result).toEqual({ message, ok: false });
      expect(mockCreateInitialUser).not.toHaveBeenCalled();
    }
  );

  it("words its failures in the language a supported locale cookie chose", async () => {
    mockLocaleCookie.mockReturnValue("en");
    mockCreateInitialUser.mockResolvedValueOnce({
      message: "Setup failed.",
      ok: false,
    });

    const { setupAction } = await import("./actions");

    await setupAction(null, setupFormData());

    expect(mockCreateInitialUser).toHaveBeenCalledWith(
      expect.objectContaining({ locale: "en" })
    );
  });

  it("words its failures in the negotiated language when the locale cookie names none this build serves", async () => {
    mockLocaleCookie.mockReturnValue("fr");
    mockCreateInitialUser.mockResolvedValueOnce({
      message: "Setup failed.",
      ok: false,
    });

    const { setupAction } = await import("./actions");

    await setupAction(null, setupFormData());

    expect(mockCreateInitialUser).toHaveBeenCalledWith(
      expect.objectContaining({ locale: "ja" })
    );
  });

  it("sends an already-completed setup to the sign-in screen", async () => {
    mockCreateInitialUser.mockResolvedValueOnce({
      alreadyCompleted: true,
      message: "Setup is already complete.",
      ok: false,
    });

    const { setupAction } = await import("./actions");

    await expect(setupAction(null, setupFormData())).rejects.toThrow(
      "NEXT_REDIRECT:"
    );
    // `toThrow` matches part of the message, so `/login?setup=done` would pass
    // there.
    expect(mockRedirect).toHaveBeenCalledWith("/login");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:setup-status");
    expect(mockUpdateTag).not.toHaveBeenCalledWith("platform:settings");
  });

  it("refuses a cross-origin submission before creating the first operator", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    const { setupAction } = await import("./actions");

    await expect(setupAction(null, setupFormData())).rejects.toThrow(
      "forbidden"
    );
    expect(mockCreateInitialUser).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
