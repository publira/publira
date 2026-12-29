import {
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import {
  SECRET_UPDATE_MODE_CLEAR,
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getPlatformStorageSettings,
  platformStorageSettingsCacheTag,
  storageTestFailureMessage,
  testPlatformStorageConnection,
  updatePlatformStorageSettings,
} from "./storage-settings";
import type { PlatformStorageInput } from "./storage-settings";

// The RPCs that ask for a re-authentication carry the session alone here: the
// step-up token beside it is read from a cookie these tests do not set.
vi.mock("./step-up", () => ({
  stepUpCallOptions: (sessionId: string) =>
    Promise.resolve({ headers: { Authorization: `Bearer ${sessionId}` } }),
}));

const {
  mockCacheLife,
  mockCacheTag,
  mockGetLocale,
  mockGetPlatformStorageSettings,
  mockResolveSessionId,
  mockTestPlatformStorageConnection,
  mockUpdatePlatformStorageSettings,
  mockVerifyPlatformSession,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetLocale: vi.fn(),
  mockGetPlatformStorageSettings: vi.fn(),
  mockResolveSessionId: vi.fn(),
  mockTestPlatformStorageConnection: vi.fn(),
  mockUpdatePlatformStorageSettings: vi.fn(),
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
    storageSettings: {
      getPlatformStorageSettings: mockGetPlatformStorageSettings,
      testPlatformStorageConnection: mockTestPlatformStorageConnection,
      updatePlatformStorageSettings: mockUpdatePlatformStorageSettings,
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
  resolveAccessToken: mockResolveSessionId,
}));

const storedSettings = {
  accessKeyId: "AKIAEXAMPLE",
  bucket: "publira-media",
  endpoint: "https://s3.example.com",
  forcePathStyle: true,
  hasSecretAccessKey: true,
  publicBaseUrl: "",
  region: "us-east-1",
  revision: 3n,
};

const input: PlatformStorageInput = {
  accessKeyId: "AKIAEXAMPLE",
  backend: "s3",
  bucket: "publira-media",
  endpoint: "https://s3.example.com",
  forcePathStyle: true,
  publicBaseUrl: "",
  region: "us-east-1",
  secretAccessKey: "",
  secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
  serviceAccountKey: "",
  serviceAccountKeyUpdateMode: SECRET_UPDATE_MODE_CLEAR,
};

const gcsInput: PlatformStorageInput = {
  accessKeyId: "",
  backend: "gcs",
  bucket: "publira_media",
  endpoint: "",
  forcePathStyle: false,
  publicBaseUrl: "",
  region: "",
  secretAccessKey: "",
  secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_CLEAR,
  serviceAccountKey: '{"type":"service_account"}',
  serviceAccountKeyUpdateMode: SECRET_UPDATE_MODE_REPLACE,
};

beforeEach(() => {
  mockResolveSessionId.mockResolvedValue("sess_abc");
  mockGetLocale.mockResolvedValue("en");
  mockVerifyPlatformSession.mockResolvedValue({
    name: "Admin",
    publicId: "usr_1",
    role: "platform_super_admin",
  });
});

describe("getPlatformStorageSettings", () => {
  it("returns the stored values and the revision", async () => {
    mockGetPlatformStorageSettings.mockResolvedValueOnce({
      settings: storedSettings,
    });

    await expect(getPlatformStorageSettings()).resolves.toEqual({
      ok: true,
      settings: {
        accessKeyId: "AKIAEXAMPLE",
        backend: "s3",
        bucket: "publira-media",
        endpoint: "https://s3.example.com",
        forcePathStyle: true,
        hasSecretAccessKey: true,
        hasServiceAccountKey: false,
        publicBaseUrl: "",
        region: "us-east-1",
        revision: 3n,
      },
    });
    expect(mockGetPlatformStorageSettings).toHaveBeenCalledWith(
      {},
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(platformStorageSettingsCacheTag).toBe("platform:storage-settings");
    expect(mockCacheTag).toHaveBeenCalledWith(platformStorageSettingsCacheTag);
    // Refreshed after a minute: `publiractl` writes the row straight to
    // Postgres, which clears no tag here.
    expect(mockCacheLife).toHaveBeenCalledWith("minutes");
  });

  it("reads a platform with nothing saved as revision 0 on S3", async () => {
    mockGetPlatformStorageSettings.mockResolvedValueOnce({ settings: {} });

    const result = await getPlatformStorageSettings();

    expect(result).toMatchObject({
      ok: true,
      settings: {
        backend: "s3",
        bucket: "",
        hasSecretAccessKey: false,
        revision: 0n,
      },
    });
  });

  it("reads a saved Cloud Storage bucket and whether its key is saved", async () => {
    mockGetPlatformStorageSettings.mockResolvedValueOnce({
      settings: {
        backend: 2,
        bucket: "publira_media",
        hasServiceAccountKey: true,
        revision: 5n,
      },
    });

    await expect(getPlatformStorageSettings()).resolves.toMatchObject({
      ok: true,
      settings: {
        accessKeyId: "",
        backend: "gcs",
        bucket: "publira_media",
        hasServiceAccountKey: true,
        region: "",
      },
    });
  });

  it("leaves the API uncalled when the session is rejected", async () => {
    mockVerifyPlatformSession.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT:/login")
    );

    await expect(getPlatformStorageSettings()).rejects.toThrow(
      /NEXT_REDIRECT/u
    );
    expect(mockGetPlatformStorageSettings).not.toHaveBeenCalled();
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetPlatformStorageSettings.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(getPlatformStorageSettings()).rejects.toThrow(
      "Could not load the storage settings. Reload the screen and try again."
    );
    expect(mockCacheLife).toHaveBeenLastCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("updatePlatformStorageSettings", () => {
  it("sends the form values with the revision the screen was rendered at", async () => {
    mockUpdatePlatformStorageSettings.mockResolvedValueOnce({
      settings: { ...storedSettings, revision: 4n },
    });

    const result = await updatePlatformStorageSettings(input, 3n, "en");

    expect(mockUpdatePlatformStorageSettings).toHaveBeenCalledWith(
      { ...input, backend: 1, expectedRevision: 3n },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
    expect(result).toMatchObject({ ok: true, settings: { revision: 4n } });
  });

  it("names Cloud Storage by its generated enum number, with the key", async () => {
    mockUpdatePlatformStorageSettings.mockResolvedValueOnce({
      settings: { backend: 2, hasServiceAccountKey: true, revision: 4n },
    });

    const result = await updatePlatformStorageSettings(gcsInput, 3n, "en");

    expect(mockUpdatePlatformStorageSettings).toHaveBeenCalledWith(
      { ...gcsInput, backend: 2, expectedRevision: 3n },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
    expect(result).toMatchObject({
      ok: true,
      settings: { backend: "gcs", hasServiceAccountKey: true },
    });
  });

  it("tells the operator to reload when another session saved first", async () => {
    mockUpdatePlatformStorageSettings.mockRejectedValueOnce(
      new ConnectError(
        "platform storage settings have changed since they were read",
        Code.FailedPrecondition
      )
    );

    await expect(
      updatePlatformStorageSettings(input, 3n, "en")
    ).resolves.toEqual({
      message:
        "Another operator changed the storage settings, so nothing was saved. Reload the screen and try again.",
      ok: false,
    });
  });

  it("localizes a missing secret encryption key", async () => {
    mockUpdatePlatformStorageSettings.mockRejectedValueOnce(
      new ConnectError(
        "secret encryption unavailable",
        Code.FailedPrecondition,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: {
              domain: "publira",
              reason: RPC_ERROR_REASON.secretEncryptionUnavailable,
            },
          },
        ]
      )
    );

    await expect(
      updatePlatformStorageSettings(
        {
          ...input,
          secretAccessKey: "new-secret",
          secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_REPLACE,
        },
        3n,
        "en"
      )
    ).resolves.toEqual({
      message:
        "The API server cannot encrypt or decrypt a saved secret because PUBLIRA_SECRET_ENCRYPTION_KEYS is unavailable. Configure the key and restart the API server.",
      ok: false,
    });
  });

  it("rethrows an error it cannot classify", async () => {
    const error = new ConnectError("boom", Code.Internal);
    mockUpdatePlatformStorageSettings.mockRejectedValueOnce(error);

    await expect(updatePlatformStorageSettings(input, 3n, "en")).rejects.toBe(
      error
    );
  });
});

describe("testPlatformStorageConnection", () => {
  it("reports success only when all four operations passed", async () => {
    mockTestPlatformStorageConnection.mockResolvedValueOnce({
      checks: [1, 2, 3, 4].map((operation) => ({
        operation,
        reason: "",
        succeeded: true,
      })),
    });

    const result = await testPlatformStorageConnection(input, "en");

    expect(result).toEqual({
      checks: [
        { detail: "", label: "Upload", status: "succeeded" },
        { detail: "", label: "Read back", status: "succeeded" },
        { detail: "", label: "List", status: "succeeded" },
        { detail: "", label: "Delete", status: "succeeded" },
      ],
      ok: true,
      succeeded: true,
    });
  });

  it("names the failed operation and marks the ones the run never reached", async () => {
    mockTestPlatformStorageConnection.mockResolvedValueOnce({
      checks: [
        { operation: 1, reason: "STORAGE_TEST_CREDENTIALS", succeeded: false },
      ],
    });

    const result = await testPlatformStorageConnection(input, "en");

    expect(result).toMatchObject({ ok: true, succeeded: false });
    expect(result.ok && result.checks.map((check) => check.status)).toEqual([
      "failed",
      "skipped",
      "skipped",
      "skipped",
    ]);
    expect(result.ok && result.checks[0]?.detail).toMatch(
      /^Authentication failed/u
    );
  });

  it("tells a permission failure apart from a connectivity one", async () => {
    mockTestPlatformStorageConnection.mockResolvedValueOnce({
      checks: [
        { operation: 1, reason: "", succeeded: true },
        { operation: 2, reason: "", succeeded: true },
        { operation: 3, reason: "STORAGE_TEST_PERMISSION", succeeded: false },
        { operation: 4, reason: "STORAGE_TEST_TIMEOUT", succeeded: false },
      ],
    });

    const result = await testPlatformStorageConnection(input, "en");

    expect(result.ok && result.checks.map((check) => check.detail)).toEqual([
      "",
      "",
      expect.stringMatching(/^Permission denied/u),
      expect.stringMatching(/^Connection timed out/u),
    ]);
  });

  it("names what to check on Cloud Storage rather than an access key", async () => {
    mockTestPlatformStorageConnection.mockResolvedValueOnce({
      checks: [
        { operation: 1, reason: "STORAGE_TEST_CREDENTIALS", succeeded: false },
      ],
    });

    const result = await testPlatformStorageConnection(gcsInput, "en");

    expect(mockTestPlatformStorageConnection).toHaveBeenCalledWith(
      { ...gcsInput, backend: 2 },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
    expect(result.ok && result.checks[0]?.detail).toBe(
      "Authentication failed: Google rejected the credential. Check the service account key, or the service account each server signs in as."
    );
  });

  it("words a reason it does not know as the unknown failure", async () => {
    mockTestPlatformStorageConnection.mockResolvedValueOnce({
      checks: [{ operation: 1, reason: "SOMETHING_NEW", succeeded: false }],
    });

    const result = await testPlatformStorageConnection(input, "en");

    expect(result.ok && result.checks[0]?.detail).toBe(
      "The storage refused for a reason Publira doesn't recognize. Check the storage provider's logs."
    );
  });

  it("rethrows an error it cannot classify", async () => {
    const error = new ConnectError("boom", Code.Internal);
    mockTestPlatformStorageConnection.mockRejectedValueOnce(error);

    await expect(testPlatformStorageConnection(input, "en")).rejects.toBe(
      error
    );
  });
});

describe("storageTestFailureMessage", () => {
  it("words a recorded STORAGE_TEST_* reason and nothing else", async () => {
    await expect(
      storageTestFailureMessage("STORAGE_TEST_BUCKET_NOT_FOUND", "en")
    ).resolves.toBe(
      "Configuration problem: the bucket wasn't found. Check the bucket name, the region, and the endpoint."
    );
    await expect(
      storageTestFailureMessage("STORAGE_TEST_BUCKET_NOT_FOUND", "en", "gcs")
    ).resolves.toBe(
      "Configuration problem: the bucket wasn't found. Check the bucket name."
    );
    await expect(
      storageTestFailureMessage("SMTP_TEST_AUTHENTICATION", "en")
    ).resolves.toBeUndefined();
  });
});
