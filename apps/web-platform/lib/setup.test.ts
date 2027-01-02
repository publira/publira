import {
  BadRequestSchema,
  Code,
  ConnectError,
} from "@publira/api-client/errors";
import { HelpLinkMode } from "@publira/api-client/platform/settings";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createInitialUser, isSetupCompleted } from "./setup";
import { platformSetupStatusCacheTag } from "./setup-status";

const {
  mockCacheLife,
  mockCacheTag,
  mockCheckSetupStatus,
  mockCreateInitialUser,
  mockDropFailedCacheEntry,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCheckSetupStatus: vi.fn(),
  mockCreateInitialUser: vi.fn(),
  mockDropFailedCacheEntry: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("next/headers", () => ({
  headers: () =>
    Promise.resolve(new Headers({ "x-forwarded-for": "203.0.113.7" })),
}));

vi.mock("@publira/api-client/platform/client", () => ({
  createPlatformApiClient: () => ({
    auth: {},
    setup: {
      checkSetupStatus: mockCheckSetupStatus,
      createInitialUser: mockCreateInitialUser,
    },
  }),
}));

vi.mock("@publira/utils/cached-read", () => ({
  dropFailedCacheEntry: mockDropFailedCacheEntry,
}));

describe("isSetupCompleted", () => {
  beforeEach(() => {
    mockCacheLife.mockReset();
    mockDropFailedCacheEntry.mockReset();
  });

  it("returns true when the API returns setup_completed=true", async () => {
    mockCheckSetupStatus.mockResolvedValueOnce({
      defaultLocale: "ja",
      setupCompleted: true,
    });

    await expect(isSetupCompleted()).resolves.toEqual({
      available: true,
      completed: true,
    });
    expect(platformSetupStatusCacheTag).toBe("platform:setup-status");
    expect(mockCacheTag).toHaveBeenCalledWith(platformSetupStatusCacheTag);
    // publiractl saves the default locale without this console, so a browser
    // asks again once its copy is a minute old.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
  });

  it("returns false when the API returns setup_completed=false", async () => {
    mockCheckSetupStatus.mockResolvedValueOnce({
      defaultLocale: "",
      setupCompleted: false,
    });

    await expect(isSetupCompleted()).resolves.toEqual({
      available: true,
      completed: false,
    });
  });

  it("returns null for expected errors", async () => {
    mockCheckSetupStatus.mockRejectedValueOnce(
      new ConnectError("setup not initialized", Code.FailedPrecondition)
    );

    await expect(isSetupCompleted()).resolves.toEqual({
      available: true,
      completed: null,
    });
  });

  it("returns unavailable when it cannot read the status", async () => {
    mockCheckSetupStatus.mockRejectedValueOnce(new Error("network"));

    await expect(isSetupCompleted()).resolves.toEqual({ available: false });
    expect(mockDropFailedCacheEntry).toHaveBeenCalledOnce();
  });
});

const unavailable = (): ConnectError =>
  new ConnectError("connect ECONNREFUSED 127.0.0.1:8000", Code.Unavailable);

const loadSetup = () => import("./setup");

/**
 * `proxy.ts` reads the setup state on every request it matches, so the read has
 * to answer even while the platform API is down: a throw there is a bare 500
 * for the whole console, with no page rendered to put an error screen on.
 *
 * Each case re-imports the module so the process-wide "last known state" starts
 * empty, which is what a freshly started server instance sees.
 */
describe("resolveSetupState", () => {
  const mockWarn = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    mockCheckSetupStatus.mockReset();
    mockWarn.mockReset();
    vi.spyOn(console, "warn").mockImplementation(mockWarn);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the values from the API unchanged", async () => {
    mockCheckSetupStatus.mockResolvedValue({
      defaultLocale: "en",
      setupCompleted: false,
    });
    const { resolveSetupState } = await loadSetup();

    await expect(resolveSetupState()).resolves.toEqual({
      completed: false,
      defaultLocale: "en",
    });
  });

  it("continues routing with the most recent API value when the connection fails", async () => {
    mockCheckSetupStatus
      .mockResolvedValueOnce({ defaultLocale: "ja", setupCompleted: false })
      .mockRejectedValueOnce(unavailable());
    const { resolveSetupState } = await loadSetup();

    await expect(resolveSetupState()).resolves.toEqual({
      completed: false,
      defaultLocale: "ja",
    });
    await expect(resolveSetupState()).resolves.toEqual({
      completed: false,
      defaultLocale: "ja",
    });
  });

  it("keeps reporting no saved language when the connection then fails", async () => {
    mockCheckSetupStatus
      .mockRejectedValueOnce(
        new ConnectError("setup not initialized", Code.FailedPrecondition)
      )
      .mockRejectedValueOnce(unavailable());
    const { resolveSetupState } = await loadSetup();

    await expect(resolveSetupState()).resolves.toEqual({
      completed: null,
      defaultLocale: "none",
    });
    await expect(resolveSetupState()).resolves.toEqual({
      completed: null,
      defaultLocale: "none",
    });
  });

  /**
   * A process that has never had an answer knows nothing about the saved
   * language, which is not the same as knowing there is none: the browser keeps
   * whatever an earlier process published rather than losing it to a restart
   * that happened during the outage.
   */
  it("treats connection errors before any API response as setup complete and the language unknown", async () => {
    const failure = unavailable();
    mockCheckSetupStatus.mockRejectedValue(failure);
    const { resolveSetupState } = await loadSetup();

    await expect(resolveSetupState()).resolves.toEqual({
      completed: true,
      defaultLocale: "unknown",
    });
    expect(mockWarn).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("checkSetupStatus"),
      failure
    );
  });

  it("uses the API response again after recovery", async () => {
    mockCheckSetupStatus
      .mockResolvedValueOnce({ defaultLocale: "", setupCompleted: false })
      .mockRejectedValueOnce(unavailable())
      .mockResolvedValueOnce({ defaultLocale: "ja", setupCompleted: true });
    const { resolveSetupState } = await loadSetup();

    await expect(resolveSetupState()).resolves.toEqual({
      completed: false,
      defaultLocale: "none",
    });
    await expect(resolveSetupState()).resolves.toEqual({
      completed: false,
      defaultLocale: "none",
    });
    await expect(resolveSetupState()).resolves.toEqual({
      completed: true,
      defaultLocale: "ja",
    });
  });

  // An outage does not change what the platform saved, and the console reading
  // the error screen it produces must not change language on the operator.
  it("keeps the saved language through an outage", async () => {
    mockCheckSetupStatus
      .mockResolvedValueOnce({ defaultLocale: "ja", setupCompleted: true })
      .mockRejectedValue(unavailable());
    const { resolveSetupState } = await loadSetup();

    await expect(resolveSetupState()).resolves.toEqual({
      completed: true,
      defaultLocale: "ja",
    });
    await expect(resolveSetupState()).resolves.toEqual({
      completed: true,
      defaultLocale: "ja",
    });
  });

  it("reports no language for a code this build has no catalog for", async () => {
    mockCheckSetupStatus.mockResolvedValue({
      defaultLocale: "fr",
      setupCompleted: true,
    });
    const { resolveSetupState } = await loadSetup();

    await expect(resolveSetupState()).resolves.toEqual({
      completed: true,
      defaultLocale: "none",
    });
  });

  // Only an outage keeps the previous language. An answer naming a code this
  // build cannot render is an answer, and publishing the language before it
  // would put a language on screen the platform no longer names.
  it("drops the remembered language once the API answers with one it cannot render", async () => {
    mockCheckSetupStatus
      .mockResolvedValueOnce({ defaultLocale: "ja", setupCompleted: true })
      .mockResolvedValueOnce({ defaultLocale: "fr", setupCompleted: true })
      .mockRejectedValueOnce(unavailable());
    const { resolveSetupState } = await loadSetup();

    await expect(resolveSetupState()).resolves.toEqual({
      completed: true,
      defaultLocale: "ja",
    });
    await expect(resolveSetupState()).resolves.toEqual({
      completed: true,
      defaultLocale: "none",
    });
    await expect(resolveSetupState()).resolves.toEqual({
      completed: true,
      defaultLocale: "none",
    });
  });
});

describe("createInitialUser", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIRA_PLATFORM_SERVICE_TOKEN", "service-token");
  });

  it("sends the chosen default locale, time zone, and currency with the platform service token and reports success", async () => {
    mockCreateInitialUser.mockResolvedValueOnce({});

    await expect(
      createInitialUser({
        defaultCurrency: "JPY",
        defaultLocale: "en",
        defaultTimezone: "America/Los_Angeles",
        email: "admin@example.com",
        locale: "en",
        name: "Admin",
        password: "password",
      })
    ).resolves.toEqual({ ok: true });
    expect(mockCreateInitialUser).toHaveBeenCalledWith(
      {
        defaultCurrency: "JPY",
        defaultLocale: "en",
        defaultTimezone: "America/Los_Angeles",
        email: "admin@example.com",
        name: "Admin",
        password: "password",
      },
      {
        headers: {
          Authorization: "Bearer service-token",
          "X-Forwarded-For": "203.0.113.7",
        },
      }
    );
  });

  it("sends the chosen Help link policy", async () => {
    mockCreateInitialUser.mockResolvedValueOnce({});

    await createInitialUser({
      defaultLocale: "en",
      defaultTimezone: "UTC",
      email: "admin@example.com",
      helpLinkPolicy: { customBaseUrl: "/help", mode: "custom" },
      locale: "en",
      name: "Admin",
      password: "password",
    });

    expect(mockCreateInitialUser).toHaveBeenCalledWith(
      expect.objectContaining({
        helpLinkPolicy: { customBaseUrl: "/help", mode: HelpLinkMode.CUSTOM },
      }),
      expect.anything()
    );
  });

  it("places a Help links base the server refuses beside its field", async () => {
    mockCreateInitialUser.mockRejectedValueOnce(
      new ConnectError("refused", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: {
            fieldViolations: [{ field: "help_link_policy.custom_base_url" }],
          },
        },
      ])
    );

    const message =
      "Enter an absolute HTTP or HTTPS URL, or a path on this host such as /help, without a user name, a password, a query, or a fragment.";

    await expect(
      createInitialUser({
        defaultLocale: "en",
        defaultTimezone: "UTC",
        email: "admin@example.com",
        helpLinkPolicy: { customBaseUrl: "https://x", mode: "custom" },
        locale: "en",
        name: "Admin",
        password: "password",
      })
    ).resolves.toEqual({
      alreadyCompleted: false,
      helpLinkCustomBaseUrlError: message,
      ok: false,
      message,
    });
  });

  it("sends an empty currency, which keeps the stored one, when none was chosen", async () => {
    mockCreateInitialUser.mockResolvedValueOnce({});

    await createInitialUser({
      defaultLocale: "en",
      defaultTimezone: "America/Los_Angeles",
      email: "admin@example.com",
      locale: "en",
      name: "Admin",
      password: "password",
    });

    expect(mockCreateInitialUser).toHaveBeenCalledWith(
      expect.objectContaining({ defaultCurrency: "" }),
      expect.anything()
    );
  });

  it("explains a currency the lock kept", async () => {
    mockCreateInitialUser.mockRejectedValueOnce(
      new ConnectError(
        "the default currency cannot change while a tenant that sells in it has a purchase",
        Code.FailedPrecondition
      )
    );

    const result = await createInitialUser({
      defaultCurrency: "EUR",
      defaultLocale: "en",
      defaultTimezone: "America/Los_Angeles",
      email: "admin@example.com",
      locale: "en",
      name: "Admin",
      password: "password",
    });

    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      alreadyCompleted: false,
      message: expect.stringMatching(/^A tenant that sells in the saved/u),
    });
  });

  it("reports an already-completed setup with its own message", async () => {
    mockCreateInitialUser.mockRejectedValueOnce(
      new ConnectError("setup already completed", Code.AlreadyExists)
    );

    await expect(
      createInitialUser({
        defaultLocale: "ja",
        defaultTimezone: "America/Los_Angeles",
        email: "admin@example.com",
        locale: "en",
        name: "Admin",
        password: "password",
      })
    ).resolves.toEqual({
      alreadyCompleted: true,
      message: "Setup is already complete. Sign in from the sign-in screen.",
      ok: false,
    });
  });

  it("reports an invalid argument as a validation message", async () => {
    mockCreateInitialUser.mockRejectedValueOnce(
      new ConnectError("invalid email", Code.InvalidArgument)
    );

    await expect(
      createInitialUser({
        defaultLocale: "ja",
        defaultTimezone: "America/Los_Angeles",
        email: "invalid",
        locale: "en",
        name: "Admin",
        password: "password",
      })
    ).resolves.toEqual({
      alreadyCompleted: false,
      message: "The submitted values are invalid. Check them and try again.",
      ok: false,
    });
  });

  it("says which field to change when the server does not know the currency", async () => {
    mockCreateInitialUser.mockRejectedValueOnce(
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

    await expect(
      createInitialUser({
        defaultCurrency: "VES",
        defaultLocale: "en",
        defaultTimezone: "America/Los_Angeles",
        email: "admin@example.com",
        locale: "en",
        name: "Admin",
        password: "password",
      })
    ).resolves.toEqual({
      alreadyCompleted: false,
      message: "The API does not recognize this currency. Choose another one.",
      ok: false,
    });
  });

  it("says which field to change when the server cannot load the time zone", async () => {
    mockCreateInitialUser.mockRejectedValueOnce(
      new ConnectError(
        "timezone must be a valid IANA time zone name",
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

    await expect(
      createInitialUser({
        defaultLocale: "en",
        defaultTimezone: "America/Ciudad_Juarez",
        email: "admin@example.com",
        locale: "en",
        name: "Admin",
        password: "password",
      })
    ).resolves.toEqual({
      alreadyCompleted: false,
      message: "Select a valid time zone.",
      ok: false,
    });
  });

  it.each([
    ["PASSWORD_TOO_SHORT", "Enter a password of at least 8 characters."],
    ["PASSWORD_TOO_LONG", "This password is too long. Enter a shorter one."],
    [
      "PASSWORD_TOO_COMMON",
      "This password is too common to use, or is your email address. Enter a different one.",
    ],
  ])("says why the API refused the password (%s)", async (reason, message) => {
    mockCreateInitialUser.mockRejectedValueOnce(
      new ConnectError("refused", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "password", reason }] },
        },
      ])
    );

    await expect(
      createInitialUser({
        defaultLocale: "en",
        defaultTimezone: "UTC",
        email: "admin@example.com",
        locale: "en",
        name: "Admin",
        password: "short",
      })
    ).resolves.toEqual({ message, alreadyCompleted: false, ok: false });
  });

  it("renders the failure copy in the locale it was given, so locale=ja is Japanese", async () => {
    mockCreateInitialUser.mockRejectedValueOnce(
      new ConnectError("setup already completed", Code.AlreadyExists)
    );

    await expect(
      createInitialUser({
        defaultLocale: "ja",
        defaultTimezone: "America/Los_Angeles",
        email: "admin@example.com",
        locale: "ja",
        name: "Admin",
        password: "password",
      })
    ).resolves.toEqual({
      alreadyCompleted: true,
      message:
        "セットアップは既に完了しています。ログイン画面からログインしてください。",
      ok: false,
    });
  });

  it("rethrows an RPC error it cannot classify", async () => {
    mockCreateInitialUser.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(
      createInitialUser({
        defaultLocale: "ja",
        defaultTimezone: "America/Los_Angeles",
        email: "admin@example.com",
        locale: "en",
        name: "Admin",
        password: "password",
      })
    ).rejects.toThrow("boom");
  });

  it("rethrows a rejection that is not an RPC error", async () => {
    mockCreateInitialUser.mockRejectedValueOnce("boom");

    await expect(
      createInitialUser({
        defaultLocale: "ja",
        defaultTimezone: "America/Los_Angeles",
        email: "admin@example.com",
        locale: "en",
        name: "Admin",
        password: "password",
      })
    ).rejects.toBe("boom");
  });
});
