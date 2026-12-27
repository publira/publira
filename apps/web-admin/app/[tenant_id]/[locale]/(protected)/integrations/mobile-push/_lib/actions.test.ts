import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockDeleteTenantFcmCredentials,
  mockGetAccessToken,
  mockSaveTenantFcmCredentials,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockDeleteTenantFcmCredentials: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockSaveTenantFcmCredentials: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/fcm-settings", () => ({
  deleteTenantFcmCredentials: mockDeleteTenantFcmCredentials,
  saveTenantFcmCredentials: mockSaveTenantFcmCredentials,
  tenantFcmSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:fcm-settings`,
}));

const PRIVATE_KEY =
  "-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----\n";

/** The fields of a service account key file the form checks. */
interface ServiceAccountKeyFields {
  client_email: string;
  private_key: string;
  project_id: string;
  type: string;
}

const serviceAccountKey = (
  overrides: Partial<ServiceAccountKeyFields> = {}
): string =>
  JSON.stringify({
    client_email: "push@example-app.iam.gserviceaccount.com",
    private_key: PRIVATE_KEY,
    project_id: "example-app",
    type: "service_account",
    ...overrides,
  });

const saveFormData = (projectId: string, keyFile?: string): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("project_id", projectId);

  if (keyFile !== undefined) {
    formData.set(
      "service_account_file",
      new File([keyFile], "key.json", { type: "application/json" })
    );
  }

  return formData;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("saveFcmCredentialsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("sends the uploaded key and clears the settings read", async () => {
    mockSaveTenantFcmCredentials.mockResolvedValueOnce({ ok: true });
    const { saveFcmCredentialsAction } = await import("./actions");

    const result = await saveFcmCredentialsAction(
      null,
      saveFormData(" example-app ", serviceAccountKey())
    );

    expect(result).toEqual({
      message: "The Firebase credentials were saved.",
      ok: true,
    });
    expect(mockSaveTenantFcmCredentials).toHaveBeenCalledWith(
      {
        projectId: "example-app",
        serviceAccountJson: serviceAccountKey(),
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:fcm-settings`
    );
  });

  it("asks for a file when none was chosen", async () => {
    const { saveFcmCredentialsAction } = await import("./actions");

    const result = await saveFcmCredentialsAction(
      null,
      saveFormData("example-app")
    );

    expect(result).toEqual({
      fieldErrors: {
        service_account_file: "Select the service account key file.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockSaveTenantFcmCredentials).not.toHaveBeenCalled();
  });

  it("refuses a file that is not JSON without repeating its contents", async () => {
    const { saveFcmCredentialsAction } = await import("./actions");

    const result = await saveFcmCredentialsAction(
      null,
      saveFormData("example-app", `${PRIVATE_KEY} trailing`)
    );

    expect(result).toEqual({
      fieldErrors: {
        service_account_file:
          "That is not JSON. Use the JSON key file downloaded for the service account.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockSaveTenantFcmCredentials).not.toHaveBeenCalled();
  });

  // The Google Play key is held to the same bound and message, so a key turned
  // away on one screen is not taken on the other.
  it("refuses a file too large to be a service account key", async () => {
    const { saveFcmCredentialsAction } = await import("./actions");

    const result = await saveFcmCredentialsAction(
      null,
      saveFormData("example-app", "x".repeat(16 * 1024 + 1))
    );

    expect(result).toEqual({
      fieldErrors: {
        service_account_file:
          "That is too large to be a service account key. Use the JSON key file downloaded for the service account.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockSaveTenantFcmCredentials).not.toHaveBeenCalled();
  });

  it("refuses JSON that is not a service account key", async () => {
    const { saveFcmCredentialsAction } = await import("./actions");

    const result = await saveFcmCredentialsAction(
      null,
      saveFormData(
        "example-app",
        serviceAccountKey({ type: "authorized_user" })
      )
    );

    expect(result?.ok).toBe(false);
    expect(result?.fieldErrors).toEqual({
      service_account_file:
        "That is not a service account key. Use the JSON key file downloaded for the service account.",
    });
    expect(mockSaveTenantFcmCredentials).not.toHaveBeenCalled();
  });

  it("names both projects when the key belongs to another one", async () => {
    const { saveFcmCredentialsAction } = await import("./actions");

    const result = await saveFcmCredentialsAction(
      null,
      saveFormData(
        "example-app",
        serviceAccountKey({ project_id: "other-app" })
      )
    );

    expect(result).toEqual({
      fieldErrors: {
        project_id:
          'The key belongs to the Firebase project "other-app", not "example-app". Upload a key from the project the mobile app is built with, or correct the project ID.',
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(result?.message).not.toContain(PRIVATE_KEY);
    expect(mockSaveTenantFcmCredentials).not.toHaveBeenCalled();
  });

  it("passes on a refusal from the server and keeps the cache", async () => {
    mockSaveTenantFcmCredentials.mockResolvedValueOnce({
      message: "The service account key could not be used.",
      ok: false,
    });
    const { saveFcmCredentialsAction } = await import("./actions");

    const result = await saveFcmCredentialsAction(
      null,
      saveFormData("example-app", serviceAccountKey())
    );

    expect(result).toEqual({
      message: "The service account key could not be used.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("deleteFcmCredentialsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("removes the credentials and clears the settings read", async () => {
    mockDeleteTenantFcmCredentials.mockResolvedValueOnce({ ok: true });
    const { deleteFcmCredentialsAction } = await import("./actions");
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);

    const result = await deleteFcmCredentialsAction(null, formData);

    expect(result).toEqual({
      message: "The Firebase credentials were removed.",
      ok: true,
    });
    expect(mockDeleteTenantFcmCredentials).toHaveBeenCalledWith(
      TENANT_ID,
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:fcm-settings`
    );
  });
});

const expectNothingSent = () => {
  expect(mockSaveTenantFcmCredentials).not.toHaveBeenCalled();
  expect(mockDeleteTenantFcmCredentials).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const writes = [
    [
      "saveFcmCredentialsAction",
      async (actions: typeof import("./actions")) =>
        await actions.saveFcmCredentialsAction(
          null,
          saveFormData("example-app", serviceAccountKey())
        ),
    ],
    [
      "deleteFcmCredentialsAction",
      async (actions: typeof import("./actions")) =>
        await actions.deleteFcmCredentialsAction(null, saveFormData("")),
    ],
  ] as const;

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (_name, run) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(run(await import("./actions"))).rejects.toThrow(
        "cross-origin request"
      );

      expectNothingSent();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken);

      await expectSignInRedirect(run(await import("./actions")));

      expectNothingSent();
    }
  );
});
