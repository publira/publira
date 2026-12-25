import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTenantConsoleSignInSettings,
  saveConsoleSignInClient,
} from "./tenant-console-sign-in-settings";

const { mockGet, mockGetAccessToken, mockUpdate } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockUpdate: vi.fn(),
}));

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));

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
  vi.clearAllMocks();
  mockGetAccessToken.mockResolvedValue("operator-token");
});

describe("getTenantConsoleSignInSettings", () => {
  it("reads the clients as the signed-in operator", async () => {
    mockGet.mockResolvedValueOnce({
      settings: {
        google: { clientId: GOOGLE_CLIENT_ID },
        microsoft: { clientId: "", directoryId: "" },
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
        revision: 4n,
      },
    });
    expect(mockGet).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer operator-token" } }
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

describe("saveConsoleSignInClient", () => {
  it("saves one provider's client and leaves the other's out of the request", async () => {
    mockUpdate.mockResolvedValueOnce({});

    await expect(
      saveConsoleSignInClient(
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
      saveConsoleSignInClient(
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
});
