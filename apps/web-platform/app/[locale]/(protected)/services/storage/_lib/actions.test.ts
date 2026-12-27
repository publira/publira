import {
  SECRET_UPDATE_MODE_CLEAR,
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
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

const s3FormData = (): FormData => {
  const formData = new FormData();
  formData.set("access_key_id", "AKIAEXAMPLE");
  formData.set("backend", "s3");
  formData.set("bucket", "publira-media");
  formData.set("credential_mode", "access_key");
  formData.set("region", "us-east-1");
  formData.set("revision", "3");
  formData.set(
    "secret_access_key_update_mode",
    String(SECRET_UPDATE_MODE_UNCHANGED)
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
  });

  it("clears the storage settings and the audit log once a save succeeds", async () => {
    mockUpdatePlatformStorageSettings.mockResolvedValueOnce({
      ok: true,
      settings: { revision: 4n },
    });

    const { updatePlatformStorageSettingsAction } = await import("./actions");

    await expect(
      updatePlatformStorageSettingsAction(null, s3FormData())
    ).resolves.toEqual({ message: "Storage settings saved.", ok: true });
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:storage-settings");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
  });

  it("keeps the stored secret access key, dropping a secret the form still holds", async () => {
    mockUpdatePlatformStorageSettings.mockResolvedValueOnce({
      ok: true,
      settings: { revision: 4n },
    });
    const formData = s3FormData();
    formData.set("secret_access_key", "stray");

    const { updatePlatformStorageSettingsAction } = await import("./actions");

    await updatePlatformStorageSettingsAction(null, formData);

    expect(mockUpdatePlatformStorageSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        accessKeyId: "AKIAEXAMPLE",
        secretAccessKey: "",
        secretAccessKeyUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
      }),
      3n,
      "en"
    );
  });

  it("clears nothing when the API refuses the save", async () => {
    mockUpdatePlatformStorageSettings.mockResolvedValueOnce({
      message: "Could not save the settings.",
      ok: false,
    });

    const { updatePlatformStorageSettingsAction } = await import("./actions");

    await expect(
      updatePlatformStorageSettingsAction(null, s3FormData())
    ).resolves.toEqual({ message: "Could not save the settings.", ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses an invalid form without calling the API or clearing a tag", async () => {
    const formData = s3FormData();
    formData.set("region", "");

    const { updatePlatformStorageSettingsAction } = await import("./actions");

    await expect(
      updatePlatformStorageSettingsAction(null, formData)
    ).resolves.toMatchObject({ ok: false });
    expect(mockUpdatePlatformStorageSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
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

  it("returns every step of a test that passed and clears the audit log alone", async () => {
    const checks = [{ detail: "", label: "Upload", status: "succeeded" }];
    mockTestPlatformStorageConnection.mockResolvedValueOnce({
      checks,
      ok: true,
      succeeded: true,
    });

    const { testPlatformStorageConnectionAction } = await import("./actions");

    await expect(
      testPlatformStorageConnectionAction(null, s3FormData())
    ).resolves.toEqual({
      checks,
      message:
        "The connection works. Publira can upload, read, list, and delete objects in this bucket.",
      ok: true,
    });
    expect(mockUpdateTag.mock.calls).toEqual([["platform:audit-logs"]]);
  });

  it("reports a test with a failed step as failed, with its steps, and clears the audit log", async () => {
    const checks = [
      { detail: "", label: "Upload", status: "succeeded" },
      { detail: "Access denied.", label: "Read", status: "failed" },
    ];

    mockTestPlatformStorageConnection.mockResolvedValueOnce({
      checks,
      ok: true,
      succeeded: false,
    });

    const { testPlatformStorageConnectionAction } = await import("./actions");

    await expect(
      testPlatformStorageConnectionAction(null, s3FormData())
    ).resolves.toEqual({
      checks,
      message: "The connection test failed. The steps below show where.",
      ok: false,
    });
    expect(mockUpdateTag.mock.calls).toEqual([["platform:audit-logs"]]);
  });

  it("clears the audit log after a test the API refused to run", async () => {
    mockTestPlatformStorageConnection.mockResolvedValueOnce({
      message: "Could not run the connection test.",
      ok: false,
    });

    const { testPlatformStorageConnectionAction } = await import("./actions");

    await expect(
      testPlatformStorageConnectionAction(null, s3FormData())
    ).resolves.toEqual({
      message: "Could not run the connection test.",
      ok: false,
    });
    expect(mockUpdateTag.mock.calls).toEqual([["platform:audit-logs"]]);
  });

  it("refuses an invalid form without calling the API or clearing a tag", async () => {
    const formData = s3FormData();
    formData.set("region", "");

    const { testPlatformStorageConnectionAction } = await import("./actions");

    await expect(
      testPlatformStorageConnectionAction(null, formData)
    ).resolves.toMatchObject({ ok: false });
    expect(mockTestPlatformStorageConnection).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("storage Actions", () => {
  it.each([
    {
      action: "updatePlatformStorageSettingsAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformStorageSettingsAction(null, s3FormData()),
    },
    {
      action: "testPlatformStorageConnectionAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.testPlatformStorageConnectionAction(null, s3FormData()),
    },
  ])(
    "$action refuses a cross-origin submission before calling the API",
    async ({ run }) => {
      mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

      await expect(run(await import("./actions"))).rejects.toThrow("forbidden");
      expect(mockUpdatePlatformStorageSettings).not.toHaveBeenCalled();
      expect(mockTestPlatformStorageConnection).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});
