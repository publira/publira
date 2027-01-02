import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getPlatformSignInSettings,
  platformSignInSettingsCacheTag,
  savePlatformSignInSettings,
} from "./sign-in-settings";

const { mockCacheTag, mockGet, mockResolveAccessToken, mockUpdate } =
  vi.hoisted(() => ({
    mockCacheTag: vi.fn(),
    mockGet: vi.fn(),
    mockResolveAccessToken: vi.fn(),
    mockUpdate: vi.fn(),
  }));

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: mockCacheTag }));

vi.mock("./api-client", () => ({
  apiClient: {
    signInSettings: {
      getPlatformSignInSettings: mockGet,
      updatePlatformSignInSettings: mockUpdate,
    },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./locale", () => ({ getLocale: () => Promise.resolve("en") }));

vi.mock("./session", () => ({ resolveAccessToken: mockResolveAccessToken }));

vi.mock("./step-up", () => ({
  stepUpCallOptions: (accessToken: string) =>
    Promise.resolve({
      headers: { Authorization: `Bearer ${accessToken}`, "X-Step-Up": "proof" },
    }),
}));

const GOOGLE_CLIENT_ID = "123456789012-abc.apps.googleusercontent.com";

beforeEach(() => {
  mockResolveAccessToken.mockResolvedValue("operator-token");
});

describe("getPlatformSignInSettings", () => {
  it("reads the clients and the password sign-in as the signed-in operator", async () => {
    mockGet.mockResolvedValueOnce({
      settings: {
        google: { clientId: GOOGLE_CLIENT_ID },
        microsoft: { clientId: "", directoryId: "" },
        passwordSignInDisabled: true,
        providerMfaAccepted: true,
        revision: 4n,
      },
    });

    await expect(getPlatformSignInSettings()).resolves.toEqual({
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
      {},
      { headers: { Authorization: "Bearer operator-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      platformSignInSettingsCacheTag
    );
  });

  it("asks an operator whose session ended to sign in", async () => {
    mockGet.mockRejectedValueOnce(
      new ConnectError("session ended", Code.Unauthenticated)
    );

    await expect(getPlatformSignInSettings()).resolves.toMatchObject({
      ok: false,
      requiresSignIn: true,
    });
  });
});

describe("savePlatformSignInSettings", () => {
  it("saves one provider's client and leaves the other's out of the request", async () => {
    mockUpdate.mockResolvedValueOnce({});

    await expect(
      savePlatformSignInSettings(
        { clientId: GOOGLE_CLIENT_ID, provider: "google" },
        4n,
        "en"
      )
    ).resolves.toEqual({ ok: true });

    const [message] = mockUpdate.mock.calls[0] ?? [];
    expect(message).toMatchObject({
      expectedRevision: 4n,
      google: { clientId: GOOGLE_CLIENT_ID },
    });
    expect(message).not.toHaveProperty("microsoft");
  });

  it("says another operator changed the clients meanwhile", async () => {
    mockUpdate.mockRejectedValueOnce(
      new ConnectError("revision moved", Code.FailedPrecondition)
    );

    await expect(
      savePlatformSignInSettings(
        { clientId: GOOGLE_CLIENT_ID, provider: "google" },
        4n,
        "en"
      )
    ).resolves.toEqual({
      message:
        "Another operator changed the sign-in settings, so nothing was saved. Reload the screen and try again.",
      ok: false,
    });
  });
});
