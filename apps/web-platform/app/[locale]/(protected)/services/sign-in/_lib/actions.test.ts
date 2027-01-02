import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { SECRET_UPDATE_MODE_CLEAR } from "@publira/utils/secret-update";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as LocaleModule from "#lib/locale";

import {
  removeClientAction,
  saveGoogleClientAction,
  saveMicrosoftClientAction,
  setPasswordSignInAction,
  setProviderMfaAction,
} from "./actions";

const { mockUpdatePlatformSignInSettings, mockUpdateTag } = vi.hoisted(() => ({
  mockUpdatePlatformSignInSettings: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: vi.fn() }));

vi.mock("#lib/auth-session", () => ({
  verifyPlatformSession: vi.fn(),
  withPlatformSessionReauth: <T>(run: () => Promise<T>) => run(),
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return { ...actual, getPlatformLocale: () => Promise.resolve("en") };
});

vi.mock("#lib/reauthentication", () => ({
  isReauthenticationRequired: () => false,
  rethrowReauthenticationRequiredRpcError: vi.fn(),
  withReauthentication: <T>(
    _locale: string,
    _role: string,
    run: () => Promise<T>
  ) => run(),
}));

vi.mock("#lib/api-client", () => ({
  SHARED_READ_CACHE_LIFE: {},
  apiClient: {
    signInSettings: {
      updatePlatformSignInSettings: mockUpdatePlatformSignInSettings,
    },
  },
  withServiceHeaders: vi.fn(),
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("session-token"),
}));

vi.mock("#lib/step-up", () => ({
  stepUpCallOptions: () =>
    Promise.resolve({ headers: { "Publira-Step-Up": "step-up" } }),
}));

const STEP_UP_OPTIONS = { headers: { "Publira-Step-Up": "step-up" } };
const GOOGLE_CLIENT_ID = "1-a.apps.googleusercontent.com";
const MICROSOFT_CLIENT_ID = "11111111-2222-3333-4444-555555555555";
const DIRECTORY_ID = "66666666-7777-8888-9999-000000000000";

const formWith = (fields: Record<string, string>): FormData => {
  const formData = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

/** What the API answers a save that needs a client left registered. */
const clientRequiredError = (reason = "SIGN_IN_CLIENT_REQUIRED") =>
  new ConnectError("client required", Code.FailedPrecondition, undefined, [
    {
      desc: ErrorInfoSchema,
      value: { reason, domain: "publira" },
    },
  ]);

beforeEach(() => {
  mockUpdatePlatformSignInSettings.mockResolvedValue({});
});

describe("the sign-in client Actions", () => {
  it("saves the Google client alone, and clears the settings and the sign-in screen's providers", async () => {
    await expect(
      saveGoogleClientAction(
        null,
        formWith({ client_id: ` ${GOOGLE_CLIENT_ID} `, revision: "4" })
      )
    ).resolves.toEqual({ message: "The client was saved.", ok: true });
    expect(mockUpdatePlatformSignInSettings).toHaveBeenCalledWith(
      {
        expectedRevision: 4n,
        google: {
          clientId: GOOGLE_CLIENT_ID,
          clientSecretUpdateMode: SECRET_UPDATE_MODE_CLEAR,
        },
      },
      STEP_UP_OPTIONS
    );
    expect(mockUpdateTag.mock.calls.flat()).toEqual([
      "platform:sign-in-settings",
      "platform:sign-in-providers",
      "platform:audit-logs",
    ]);
  });

  it("saves the Microsoft client with its directory", async () => {
    await saveMicrosoftClientAction(
      null,
      formWith({
        client_id: MICROSOFT_CLIENT_ID,
        directory_id: DIRECTORY_ID,
        revision: "0",
      })
    );

    expect(mockUpdatePlatformSignInSettings).toHaveBeenCalledWith(
      {
        expectedRevision: 0n,
        microsoft: {
          clientId: MICROSOFT_CLIENT_ID,
          clientSecretUpdateMode: SECRET_UPDATE_MODE_CLEAR,
          directoryId: DIRECTORY_ID,
        },
      },
      STEP_UP_OPTIONS
    );
  });

  it.each([
    [saveGoogleClientAction, { client_id: "abc" }, "googleusercontent.com"],
    [saveGoogleClientAction, { client_id: "" }, "googleusercontent.com"],
    [
      saveMicrosoftClientAction,
      { client_id: MICROSOFT_CLIENT_ID, directory_id: "contoso.com" },
      "directory (tenant) ID",
    ],
  ])(
    "refuses an ID the provider does not issue without calling the API (%#)",
    async (action, fields, message) => {
      const result = await action(null, formWith({ ...fields, revision: "0" }));

      expect(result).toMatchObject({ ok: false });
      expect(result?.message).toContain(message);
      expect(mockUpdatePlatformSignInSettings).not.toHaveBeenCalled();
    }
  );

  it("removes a client by saving it empty", async () => {
    await expect(
      removeClientAction(
        null,
        formWith({ provider: "microsoft", revision: "2" })
      )
    ).resolves.toEqual({ message: "The client was removed.", ok: true });
    expect(mockUpdatePlatformSignInSettings).toHaveBeenCalledWith(
      {
        expectedRevision: 2n,
        microsoft: {
          clientId: "",
          clientSecretUpdateMode: SECRET_UPDATE_MODE_CLEAR,
          directoryId: "",
        },
      },
      STEP_UP_OPTIONS
    );
  });

  it("puts the API's refusal of an ID on its field", async () => {
    mockUpdatePlatformSignInSettings.mockRejectedValueOnce(
      new ConnectError("invalid", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "google.client_id" }] },
        },
      ])
    );

    await expect(
      saveGoogleClientAction(
        null,
        formWith({ client_id: GOOGLE_CLIENT_ID, revision: "0" })
      )
    ).resolves.toMatchObject({
      fieldErrors: {
        client_id: expect.stringContaining("googleusercontent.com"),
      },
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("says another operator saved first", async () => {
    mockUpdatePlatformSignInSettings.mockRejectedValueOnce(
      new ConnectError("stale", Code.FailedPrecondition)
    );

    const result = await saveGoogleClientAction(
      null,
      formWith({ client_id: GOOGLE_CLIENT_ID, revision: "0" })
    );

    expect(result?.message).toContain("Another operator changed");
  });

  it("says to turn the password sign-in on before the last client is removed", async () => {
    mockUpdatePlatformSignInSettings.mockRejectedValueOnce(
      clientRequiredError()
    );

    const result = await removeClientAction(
      null,
      formWith({ provider: "google", revision: "2" })
    );

    expect(result).toEqual({
      message:
        "Password sign-in is off, so the last client can't be removed. Turn password sign-in on first.",
      ok: false,
    });
  });
});

describe("setPasswordSignInAction", () => {
  it.each([
    ["off", true],
    ["on", false],
  ])(
    "turns the password sign-in %s alone, and clears the sign-in screen's options",
    async (value, passwordSignInDisabled) => {
      await expect(
        setPasswordSignInAction(
          null,
          formWith({ password_sign_in: value, revision: "5" })
        )
      ).resolves.toMatchObject({ ok: true });
      expect(mockUpdatePlatformSignInSettings).toHaveBeenCalledWith(
        { expectedRevision: 5n, passwordSignInDisabled },
        STEP_UP_OPTIONS
      );
      expect(mockUpdateTag.mock.calls.flat()).toEqual([
        "platform:sign-in-settings",
        "platform:sign-in-providers",
        "platform:audit-logs",
      ]);
    }
  );

  it("says a client is needed when the API refuses to turn it off without one", async () => {
    mockUpdatePlatformSignInSettings.mockRejectedValueOnce(
      clientRequiredError()
    );

    const result = await setPasswordSignInAction(
      null,
      formWith({ password_sign_in: "off", revision: "0" })
    );

    expect(result).toMatchObject({ ok: false });
    expect(result?.message).toContain("Register a Google or Microsoft client");
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("changes nothing for a value the form does not post", async () => {
    await expect(
      setPasswordSignInAction(
        null,
        formWith({ password_sign_in: "", revision: "0" })
      )
    ).resolves.toMatchObject({ ok: false });
    expect(mockUpdatePlatformSignInSettings).not.toHaveBeenCalled();
  });
});

describe("setProviderMfaAction", () => {
  it.each([
    ["on", true],
    ["off", false],
  ])(
    "turns leaving the second factor to the providers %s alone",
    async (value, providerMfaAccepted) => {
      await expect(
        setProviderMfaAction(
          null,
          formWith({ provider_mfa: value, revision: "5" })
        )
      ).resolves.toEqual({ message: "", ok: true });
      expect(mockUpdatePlatformSignInSettings).toHaveBeenCalledWith(
        { expectedRevision: 5n, providerMfaAccepted },
        STEP_UP_OPTIONS
      );
      expect(mockUpdateTag).toHaveBeenCalledWith("platform:sign-in-settings");
    }
  );

  it("says a client is needed when the API refuses to turn it on without one", async () => {
    mockUpdatePlatformSignInSettings.mockRejectedValueOnce(
      clientRequiredError("PROVIDER_MFA_CLIENT_REQUIRED")
    );

    await expect(
      setProviderMfaAction(
        null,
        formWith({ provider_mfa: "on", revision: "0" })
      )
    ).resolves.toEqual({
      message: "Register a Google or Microsoft client to turn it on.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("says to turn it off before the last client is removed", async () => {
    mockUpdatePlatformSignInSettings.mockRejectedValueOnce(
      clientRequiredError("PROVIDER_MFA_CLIENT_REQUIRED")
    );

    const result = await removeClientAction(
      null,
      formWith({ provider: "google", revision: "2" })
    );

    expect(result).toMatchObject({ ok: false });
    expect(result?.message).toContain("Turn that off first.");
  });

  it("changes nothing for a value the form does not post", async () => {
    await expect(
      setProviderMfaAction(null, formWith({ provider_mfa: "", revision: "0" }))
    ).resolves.toMatchObject({ ok: false });
    expect(mockUpdatePlatformSignInSettings).not.toHaveBeenCalled();
  });
});
