import {
  BadRequestSchema,
  Code,
  ConnectError,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  removeConsoleClientAction,
  saveConsoleGoogleClientAction,
  saveConsoleMicrosoftClientAction,
  setConsolePasswordSignInAction,
} from "./console-client-actions";

const { mockUpdateSettings, mockUpdateTag } = vi.hoisted(() => ({
  mockUpdateSettings: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: vi.fn() }));

vi.mock("#lib/auth-session", () => ({
  withAdminSessionReauth: <T>(run: () => Promise<T>) => run(),
}));

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/reauthentication", () => ({
  isReauthenticationRequired: () => false,
  rethrowReauthenticationRequiredRpcError: vi.fn(),
  withReauthentication: <T>(
    _tenantId: string,
    _locale: string,
    run: () => Promise<T>
  ) => run(),
}));

vi.mock("#lib/api-client", () => ({
  apiClient: {
    tenantSettings: {
      updateTenantConsoleSignInSettings: mockUpdateSettings,
    },
  },
  withSessionHeaders: vi.fn(),
}));

vi.mock("#lib/session", () => ({
  getAccessToken: () => Promise.resolve("session-token"),
}));

vi.mock("#lib/step-up", () => ({
  stepUpCallOptions: () =>
    Promise.resolve({ headers: { "Publira-Step-Up": "step-up" } }),
}));

const STEP_UP_OPTIONS = { headers: { "Publira-Step-Up": "step-up" } };
const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";
const GOOGLE_CLIENT_ID = "1-a.apps.googleusercontent.com";
const MICROSOFT_CLIENT_ID = "11111111-2222-3333-4444-555555555555";
const DIRECTORY_ID = "66666666-7777-8888-9999-000000000000";

/** `SecretUpdateMode.CLEAR`: the console stores no client secret. */
const CLEAR = 3;

const formWith = (fields: Record<string, string>): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

beforeEach(() => {
  vi.clearAllMocks();
  mockUpdateSettings.mockResolvedValue({});
});

describe("the sign-in client Actions", () => {
  it("saves the Google client alone, and clears the settings and the sign-in screen's providers", async () => {
    await expect(
      saveConsoleGoogleClientAction(
        null,
        formWith({ client_id: ` ${GOOGLE_CLIENT_ID} `, revision: "4" })
      )
    ).resolves.toEqual({ message: "The client was saved.", ok: true });
    expect(mockUpdateSettings).toHaveBeenCalledWith(
      {
        expectedRevision: 4n,
        google: { clientId: GOOGLE_CLIENT_ID, clientSecretUpdateMode: CLEAR },
        tenant: { tenantId: TENANT_ID },
      },
      STEP_UP_OPTIONS
    );
    expect(mockUpdateTag.mock.calls.flat()).toEqual([
      `tenant:${TENANT_ID}:console-sign-in-settings`,
      `tenant:${TENANT_ID}:console-sign-in-providers`,
    ]);
  });

  it("saves the Microsoft client with its directory", async () => {
    await saveConsoleMicrosoftClientAction(
      null,
      formWith({
        client_id: MICROSOFT_CLIENT_ID,
        directory_id: DIRECTORY_ID,
        revision: "0",
      })
    );

    expect(mockUpdateSettings).toHaveBeenCalledWith(
      {
        expectedRevision: 0n,
        microsoft: {
          clientId: MICROSOFT_CLIENT_ID,
          clientSecretUpdateMode: CLEAR,
          directoryId: DIRECTORY_ID,
        },
        tenant: { tenantId: TENANT_ID },
      },
      STEP_UP_OPTIONS
    );
  });

  it.each([
    [
      saveConsoleGoogleClientAction,
      { client_id: "abc" },
      "client_id",
      "googleusercontent.com",
    ],
    [
      saveConsoleGoogleClientAction,
      { client_id: "" },
      "client_id",
      "googleusercontent.com",
    ],
    [
      saveConsoleMicrosoftClientAction,
      { client_id: MICROSOFT_CLIENT_ID, directory_id: "contoso.com" },
      "directory_id",
      "directory (tenant) ID",
    ],
  ])(
    "refuses an ID the provider does not issue without calling the API (%#)",
    async (action, fields, field, message) => {
      const result = await action(null, formWith({ ...fields, revision: "0" }));

      expect(result).toMatchObject({
        fieldErrors: { [field]: expect.stringContaining(message) },
        ok: false,
      });
      expect(mockUpdateSettings).not.toHaveBeenCalled();
    }
  );

  it("removes a client by saving it empty", async () => {
    await expect(
      removeConsoleClientAction(
        null,
        formWith({ provider: "microsoft", revision: "2" })
      )
    ).resolves.toEqual({ message: "The client was removed.", ok: true });
    expect(mockUpdateSettings).toHaveBeenCalledWith(
      {
        expectedRevision: 2n,
        microsoft: {
          clientId: "",
          clientSecretUpdateMode: CLEAR,
          directoryId: "",
        },
        tenant: { tenantId: TENANT_ID },
      },
      STEP_UP_OPTIONS
    );
  });

  it("puts the API's refusal of an ID on its field", async () => {
    mockUpdateSettings.mockRejectedValueOnce(
      new ConnectError("invalid", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "google.client_id" }] },
        },
      ])
    );

    await expect(
      saveConsoleGoogleClientAction(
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

  it("says the settings were changed elsewhere first", async () => {
    mockUpdateSettings.mockRejectedValueOnce(
      new ConnectError("stale", Code.FailedPrecondition)
    );

    const result = await saveConsoleGoogleClientAction(
      null,
      formWith({ client_id: GOOGLE_CLIENT_ID, revision: "0" })
    );

    expect(result?.message).toContain("changed elsewhere");
  });

  it.each([
    ["off", true],
    ["on", false],
  ])(
    "turns the password sign-in %s alone, and clears what the sign-in screen reads",
    async (passwordSignIn, disabled) => {
      await expect(
        setConsolePasswordSignInAction(
          null,
          formWith({ password_sign_in: passwordSignIn, revision: "4" })
        )
      ).resolves.toEqual({ message: "", ok: true });
      expect(mockUpdateSettings).toHaveBeenCalledWith(
        {
          expectedRevision: 4n,
          passwordSignInDisabled: disabled,
          tenant: { tenantId: TENANT_ID },
        },
        STEP_UP_OPTIONS
      );
      expect(mockUpdateTag.mock.calls.flat()).toEqual([
        `tenant:${TENANT_ID}:console-sign-in-settings`,
        `tenant:${TENANT_ID}:console-sign-in-providers`,
      ]);
    }
  );

  it("refuses anything but on and off without calling the API", async () => {
    await expect(
      setConsolePasswordSignInAction(
        null,
        formWith({ password_sign_in: "maybe", revision: "4" })
      )
    ).resolves.toMatchObject({ ok: false });
    expect(mockUpdateSettings).not.toHaveBeenCalled();
  });
});
