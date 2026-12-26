import {
  SECRET_UPDATE_MODE_CLEAR,
  SECRET_UPDATE_MODE_REPLACE,
} from "@publira/utils/secret-update";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as LocaleModule from "#lib/locale";
import type * as StepUpModule from "#lib/step-up";

const {
  mockAssertSameOrigin,
  mockGetPlatformLocale,
  mockResolveAccessToken,
  mockTestPlatformStorageConnection,
  mockUpdatePlatformStorageSettings,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetPlatformLocale: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockTestPlatformStorageConnection: vi.fn(),
  mockUpdatePlatformStorageSettings: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

// This browser holds a step-up token, so each Action reaches the call it
// makes; asking before the call is `lib/reauthentication.test.ts`'s.
vi.mock("#lib/step-up", async (importOriginal) => ({
  ...(await importOriginal<typeof StepUpModule>()),
  hasStepUpToken: () => Promise.resolve(true),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/audit-logs", () => ({
  platformAuditLogsCacheTag: "platform:audit-logs",
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return {
    ...actual,
    getPlatformLocale: mockGetPlatformLocale,
  };
});

vi.mock("#lib/storage-settings", () => ({
  platformStorageSettingsCacheTag: "platform:storage-settings",
  testPlatformStorageConnection: mockTestPlatformStorageConnection,
  updatePlatformStorageSettings: mockUpdatePlatformStorageSettings,
}));

const serviceAccountKey = JSON.stringify({
  client_email: "publira@example.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n",
  type: "service_account",
});

const gcsFormData = (key: string): FormData => {
  const formData = new FormData();
  formData.set("backend", "gcs");
  formData.set("bucket", "publira_media");
  formData.set("credential_mode", "service_account_key");
  formData.set("revision", "3");
  formData.set(
    "service_account_key",
    new File([key], "publira-storage.json", { type: "application/json" })
  );
  formData.set(
    "service_account_key_update_mode",
    String(SECRET_UPDATE_MODE_REPLACE)
  );

  return formData;
};

const gcsInput = {
  serviceAccountKey,
  accessKeyId: "",
  backend: "gcs",
  bucket: "publira_media",
  endpoint: "",
  forcePathStyle: false,
  publicBaseUrl: "",
  region: "",
  secretAccessKey: "",
  secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_CLEAR,
  serviceAccountKeyUpdateMode: SECRET_UPDATE_MODE_REPLACE,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  // `withPlatformSessionReauth` resolves the session before the mutation
  // runs; without a token the Action would redirect to /login.
  mockResolveAccessToken.mockResolvedValue("session-token");
  mockGetPlatformLocale.mockResolvedValue("en");
});

describe("updatePlatformStorageSettingsAction", () => {
  it("saves a Cloud Storage bucket with the key the chosen file holds", async () => {
    mockUpdatePlatformStorageSettings.mockResolvedValueOnce({
      ok: true,
      settings: { revision: 4n },
    });

    const { updatePlatformStorageSettingsAction } = await import("./actions");

    await expect(
      updatePlatformStorageSettingsAction(null, gcsFormData(serviceAccountKey))
    ).resolves.toEqual({ message: "Storage settings saved.", ok: true });
    expect(mockUpdatePlatformStorageSettings).toHaveBeenCalledWith(
      gcsInput,
      3n,
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:storage-settings");
  });

  it("refuses a file that is not a service account key before calling the API", async () => {
    const { updatePlatformStorageSettingsAction } = await import("./actions");

    await expect(
      updatePlatformStorageSettingsAction(
        null,
        gcsFormData(JSON.stringify({ type: "authorized_user" }))
      )
    ).resolves.toEqual({
      message:
        "That file is not a service account key. Choose the JSON key file downloaded for the service account.",
      ok: false,
    });
    expect(mockUpdatePlatformStorageSettings).not.toHaveBeenCalled();
  });
});

describe("testPlatformStorageConnectionAction", () => {
  it("tests the key file before it is saved", async () => {
    mockTestPlatformStorageConnection.mockResolvedValueOnce({
      checks: [],
      ok: true,
      succeeded: true,
    });

    const { testPlatformStorageConnectionAction } = await import("./actions");

    await expect(
      testPlatformStorageConnectionAction(null, gcsFormData(serviceAccountKey))
    ).resolves.toMatchObject({ ok: true });
    expect(mockTestPlatformStorageConnection).toHaveBeenCalledWith(
      gcsInput,
      "en"
    );
  });
});
