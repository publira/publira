import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UpdateTenantSignInSettingsInput } from "./tenant-sign-in-settings";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockGetTenantSignInSettingsApi,
  mockUpdateTenantSignInSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantSignInSettingsApi: vi.fn(),
  mockUpdateTenantSignInSettingsApi: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    tenantSettings: {
      getTenantSignInSettings: mockGetTenantSignInSettingsApi,
      updateTenantSignInSettings: mockUpdateTenantSignInSettingsApi,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

// The RPCs that ask for a re-authentication carry the session alone here: the
// step-up token beside it is read from a cookie these tests do not set.
vi.mock("./step-up", () => ({
  stepUpCallOptions: (sessionId: string) =>
    Promise.resolve({ headers: { Authorization: `Bearer ${sessionId}` } }),
}));

const WEB_CLIENT_ID = "1234-abc.apps.googleusercontent.com";
const IOS_CLIENT_ID = "1234-ios.apps.googleusercontent.com";
const MICROSOFT_CLIENT_ID = "11111111-2222-3333-4444-555555555555";

const STORED = {
  apple: {
    bundleIdentifier: "com.example.reader",
    enabled: true,
    keyId: "KEY1234567",
    privateKeyConfigured: true,
    privateKeyHint: "MIGT…abcd",
    ready: true,
    servicesId: "com.example.web",
    teamId: "TEAM123456",
  },
  google: {
    enabled: true,
    iosClientId: IOS_CLIENT_ID,
    ready: true,
    webClientId: WEB_CLIENT_ID,
  },
  microsoft: {
    clientId: MICROSOFT_CLIENT_ID,
    clientSecretConfigured: true,
    clientSecretHint: "abc…xyz",
    enabled: true,
    ready: true,
  },
};

const INPUT: UpdateTenantSignInSettingsInput = {
  apple: {
    enabled: true,
    keyId: "KEY1234567",
    privateKey: { mode: 2, value: "-----BEGIN PRIVATE KEY-----" },
    servicesId: "com.example.web",
    teamId: "TEAM123456",
  },
  google: {
    enabled: true,
    iosClientId: "",
    webClientId: WEB_CLIENT_ID,
  },
  microsoft: {
    clientId: MICROSOFT_CLIENT_ID,
    clientSecret: { mode: 2, value: "client-secret" },
    enabled: true,
  },
  tenantId: " TENANT001 ",
};

const fieldViolation = (field: string) =>
  new ConnectError("rejected", Code.InvalidArgument, undefined, [
    { desc: BadRequestSchema, value: { fieldViolations: [{ field }] } },
  ]);

describe("tenant-sign-in-settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads every provider under the tenant's tag", async () => {
    mockGetTenantSignInSettingsApi.mockResolvedValueOnce({ settings: STORED });

    const { getTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    const result = await getTenantSignInSettings("TENANT001", "en");

    expect(result).toEqual({ ok: true, settings: STORED });
    expect(mockGetTenantSignInSettingsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:sign-in-settings"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("reads a tenant that saved nothing as every provider off", async () => {
    mockGetTenantSignInSettingsApi.mockResolvedValueOnce({});

    const { getTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    const result = await getTenantSignInSettings("TENANT001", "en");

    expect(result).toEqual({
      ok: true,
      settings: {
        apple: {
          bundleIdentifier: "",
          enabled: false,
          keyId: "",
          privateKeyConfigured: false,
          privateKeyHint: "",
          ready: false,
          servicesId: "",
          teamId: "",
        },
        google: {
          enabled: false,
          iosClientId: "",
          ready: false,
          webClientId: "",
        },
        microsoft: {
          clientId: "",
          clientSecretConfigured: false,
          clientSecretHint: "",
          enabled: false,
          ready: false,
        },
      },
    });
  });

  it("asks for a sign-in when there is no session", async () => {
    mockGetAccessToken.mockResolvedValueOnce("");

    const { getTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    const result = await getTenantSignInSettings("TENANT001", "en");

    expect(result).toMatchObject({ ok: false, requiresSignIn: true });
    expect(mockGetTenantSignInSettingsApi).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("reports a read the API could not answer and does not keep it", async () => {
    mockGetTenantSignInSettingsApi.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );

    const { getTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    const result = await getTenantSignInSettings("TENANT001", "en");

    expect(result).toMatchObject({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
      requiresSignIn: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantSignInSettingsApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    await expect(getTenantSignInSettings("TENANT001", "en")).rejects.toThrow(
      Error
    );
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("writes every provider with each secret's update mode", async () => {
    mockUpdateTenantSignInSettingsApi.mockResolvedValueOnce({
      settings: STORED,
    });

    const { updateTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    const result = await updateTenantSignInSettings(INPUT, "en");

    expect(result).toEqual({ ok: true, settings: STORED });
    expect(mockUpdateTenantSignInSettingsApi).toHaveBeenCalledWith(
      {
        apple: {
          enabled: true,
          keyId: "KEY1234567",
          privateKey: "-----BEGIN PRIVATE KEY-----",
          privateKeyUpdateMode: 2,
          servicesId: "com.example.web",
          teamId: "TEAM123456",
        },
        google: {
          enabled: true,
          iosClientId: "",
          webClientId: WEB_CLIENT_ID,
        },
        microsoft: {
          clientId: MICROSOFT_CLIENT_ID,
          clientSecret: "client-secret",
          clientSecretUpdateMode: 2,
          enabled: true,
        },
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("names the Apple field the API refused", async () => {
    mockUpdateTenantSignInSettingsApi.mockRejectedValueOnce(
      fieldViolation("apple.private_key")
    );

    const { updateTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    const result = await updateTenantSignInSettings(INPUT, "en");

    expect(result).toEqual({
      fieldErrors: {
        privateKey:
          "The key was refused. Choose the .p8 file the Apple Developer account issued for Sign in with Apple.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("puts a refused Google client ID on each ID that was entered", async () => {
    mockUpdateTenantSignInSettingsApi.mockRejectedValueOnce(
      fieldViolation("google")
    );

    const { updateTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    const result = await updateTenantSignInSettings(INPUT, "en");

    expect(result).toMatchObject({
      fieldErrors: {
        webClientId:
          "Enter a client ID ending in .apps.googleusercontent.com, as the Google Cloud console shows it.",
      },
      ok: false,
    });
    expect(result.ok ? undefined : result.fieldErrors).not.toHaveProperty(
      "iosClientId"
    );
  });

  it("names the Microsoft client ID the API refused", async () => {
    mockUpdateTenantSignInSettingsApi.mockRejectedValueOnce(
      fieldViolation("microsoft.client_id")
    );

    const { updateTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    const result = await updateTenantSignInSettings(INPUT, "en");

    expect(result).toEqual({
      fieldErrors: {
        microsoftClientId:
          "Enter the application (client) ID as the Microsoft Entra admin center shows it, such as 11111111-2222-3333-4444-555555555555.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("says the console's last client can't go while its password sign-in is off", async () => {
    mockUpdateTenantSignInSettingsApi.mockRejectedValueOnce(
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

    const { updateTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    await expect(updateTenantSignInSettings(INPUT, "en")).resolves.toEqual({
      message: expect.stringContaining(
        "Password sign-in to the console is off"
      ),
      ok: false,
    });
  });

  it("falls back to the save message for a refusal no field explains", async () => {
    mockUpdateTenantSignInSettingsApi.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );

    const { updateTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    const result = await updateTenantSignInSettings(INPUT, "en");

    expect(result).toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });

  it("rethrows a session the API rejected", async () => {
    const error = new ConnectError("expired", Code.Unauthenticated);
    mockUpdateTenantSignInSettingsApi.mockRejectedValueOnce(error);

    const { updateTenantSignInSettings } =
      await import("./tenant-sign-in-settings");

    await expect(updateTenantSignInSettings(INPUT, "en")).rejects.toBe(error);
  });
});
