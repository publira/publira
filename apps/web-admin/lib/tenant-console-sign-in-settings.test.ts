import {
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTenantConsoleSignInSettings,
  saveTenantConsoleSignInSettings,
  tenantConsoleSignInSettingsCacheTag,
} from "./tenant-console-sign-in-settings";

const { mockCacheTag, mockGet, mockGetAccessToken, mockUpdate } = vi.hoisted(
  () => ({
    mockCacheTag: vi.fn(),
    mockGet: vi.fn(),
    mockGetAccessToken: vi.fn(),
    mockUpdate: vi.fn(),
  })
);

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: mockCacheTag }));

vi.mock("./api-client", () => ({
  apiClient: {
    tenantSettings: {
      getTenantConsoleSignInSettings: mockGet,
      updateTenantConsoleSignInSettings: mockUpdate,
    },
  },
  withSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./session", () => ({ getAccessToken: mockGetAccessToken }));

vi.mock("./step-up", () => ({
  stepUpCallOptions: (accessToken: string) =>
    Promise.resolve({
      headers: { Authorization: `Bearer ${accessToken}`, "X-Step-Up": "proof" },
    }),
}));

const GOOGLE_CLIENT_ID = "123456789012-abc.apps.googleusercontent.com";

beforeEach(() => {
  mockGetAccessToken.mockResolvedValue("operator-token");
});

describe("getTenantConsoleSignInSettings", () => {
  it("reads the clients as the signed-in operator", async () => {
    mockGet.mockResolvedValueOnce({
      settings: {
        google: { clientId: GOOGLE_CLIENT_ID },
        microsoft: { clientId: "", directoryId: "" },
        passwordSignInDisabled: true,
        providerMfaAccepted: true,
        revision: 4n,
      },
    });

    await expect(
      getTenantConsoleSignInSettings("TENANT001", "en")
    ).resolves.toEqual({
      ok: true,
      settings: {
        googleClientId: GOOGLE_CLIENT_ID,
        microsoftClientId: "",
        microsoftDirectoryId: "",
        passwordSignInDisabled: true,
        providerMfaAccepted: true,
        revision: 4n,
      },
    });
    expect(mockGet).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer operator-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      tenantConsoleSignInSettingsCacheTag("TENANT001")
    );
  });

  it("asks an operator whose session ended to sign in", async () => {
    mockGet.mockRejectedValueOnce(
      new ConnectError("session ended", Code.Unauthenticated)
    );

    await expect(
      getTenantConsoleSignInSettings("TENANT001", "en")
    ).resolves.toMatchObject({
      ok: false,
      requiresSignIn: true,
    });
  });
});

describe("saveTenantConsoleSignInSettings", () => {
  it("saves one provider's client and leaves the other's out of the request", async () => {
    mockUpdate.mockResolvedValueOnce({});

    await expect(
      saveTenantConsoleSignInSettings(
        "TENANT001",
        { clientId: GOOGLE_CLIENT_ID, provider: "google" },
        4n,
        "en"
      )
    ).resolves.toEqual({ ok: true });

    const [message] = mockUpdate.mock.calls[0] ?? [];
    expect(message).toMatchObject({
      expectedRevision: 4n,
      google: { clientId: GOOGLE_CLIENT_ID },
      tenant: { tenantId: "TENANT001" },
    });
    expect(message).not.toHaveProperty("microsoft");
  });

  it("says the clients were changed elsewhere meanwhile", async () => {
    mockUpdate.mockRejectedValueOnce(
      new ConnectError("revision moved", Code.FailedPrecondition)
    );

    await expect(
      saveTenantConsoleSignInSettings(
        "TENANT001",
        { clientId: GOOGLE_CLIENT_ID, provider: "google" },
        4n,
        "en"
      )
    ).resolves.toEqual({
      message:
        "These settings were changed elsewhere while this page was open, so nothing was saved. Reload the page and try again.",
      ok: false,
    });
  });

  it("turns the password sign-in off and leaves both clients out of the request", async () => {
    mockUpdate.mockResolvedValueOnce({});

    await expect(
      saveTenantConsoleSignInSettings(
        "TENANT001",
        { passwordSignInDisabled: true },
        4n,
        "en"
      )
    ).resolves.toEqual({ ok: true });
    expect(mockUpdate.mock.calls[0]?.[0]).toEqual({
      expectedRevision: 4n,
      passwordSignInDisabled: true,
      tenant: { tenantId: "TENANT001" },
    });
  });

  it.each([
    [
      "removing the last client while the password sign-in is off",
      { clientId: "", provider: "google" },
      "its last client can't be removed",
    ],
    [
      "turning the password sign-in off without a client",
      { passwordSignInDisabled: true },
      "Set up a Google or Microsoft client",
    ],
  ] as const)("says why the API refused %s", async (_case, update, message) => {
    mockUpdate.mockRejectedValueOnce(
      new ConnectError("refused", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: {
            domain: "publira",
            reason: RPC_ERROR_REASON.signInClientRequired,
          },
        },
      ])
    );

    await expect(
      saveTenantConsoleSignInSettings("TENANT001", update, 4n, "en")
    ).resolves.toEqual({
      message: expect.stringContaining(message),
      ok: false,
    });
  });
});
