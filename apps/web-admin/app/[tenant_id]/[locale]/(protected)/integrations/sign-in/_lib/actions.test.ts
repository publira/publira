import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockGetAccessToken,
  mockUpdateTag,
  mockUpdateTenantSignInSettings,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockUpdateTag: vi.fn(),
  mockUpdateTenantSignInSettings: vi.fn(),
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

vi.mock("#lib/tenant-sign-in-settings", () => ({
  tenantSignInSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:sign-in-settings`,
  updateTenantSignInSettings: mockUpdateTenantSignInSettings,
}));

const APPLE_KEY = `-----BEGIN PRIVATE KEY-----
MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg
-----END PRIVATE KEY-----`;

const WEB_CLIENT_ID = "123456789012-abc123.apps.googleusercontent.com";
const IOS_CLIENT_ID = "123456789012-def456.apps.googleusercontent.com";
const MICROSOFT_CLIENT_ID = "11111111-2222-3333-4444-555555555555";

const signInFormData = (
  values: Record<string, string>,
  files: Record<string, File> = {}
): FormData => {
  const formData = new FormData();

  for (const [name, value] of Object.entries({
    apple_private_key_configured: "0",
    apple_private_key_mode: "replace",
    credential_microsoft_client_secret_configured: "0",
    credential_microsoft_client_secret_mode: "replace",
    tenant_id: TENANT_ID,
    ...values,
  })) {
    formData.set(name, value);
  }

  for (const [name, file] of Object.entries(files)) {
    formData.set(name, file);
  }

  return formData;
};

const VALIDATION = "Please check the information you entered.";

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("updateTenantSignInSettingsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("saves every provider with the key from the chosen file, then clears the cache tag", async () => {
    mockUpdateTenantSignInSettings.mockResolvedValueOnce({
      ok: true,
      settings: {},
    });

    const { updateTenantSignInSettingsAction } = await import("./actions");

    const result = await updateTenantSignInSettingsAction(
      null,
      signInFormData(
        {
          apple_enabled: "on",
          apple_key_id: " 2x9r4hxf34 ",
          apple_private_key: "ignored when a file is chosen",
          apple_services_id: " com.example.web ",
          apple_team_id: "abcde12345",
          google_enabled: "on",
          google_ios_client_id: "",
          google_web_client_id: ` ${WEB_CLIENT_ID} `,
          microsoft_client_id: ` ${MICROSOFT_CLIENT_ID} `,
          credential_microsoft_client_secret: "client-secret",
          microsoft_enabled: "on",
        },
        { apple_private_key_file: new File([`${APPLE_KEY}\n`], "AuthKey.p8") }
      )
    );

    expect(result).toEqual({
      message: "The sign-in providers were saved.",
      ok: true,
    });
    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockUpdateTenantSignInSettings).toHaveBeenCalledWith(
      {
        apple: {
          enabled: true,
          keyId: "2X9R4HXF34",
          privateKey: { mode: 2, value: APPLE_KEY },
          servicesId: "com.example.web",
          teamId: "ABCDE12345",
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
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:sign-in-settings`
    );
  });

  it("sends a write without a session to sign-in", async () => {
    await endSessionOnce(mockGetAccessToken);
    const { updateTenantSignInSettingsAction } = await import("./actions");

    await expectSignInRedirect(
      updateTenantSignInSettingsAction(
        null,
        signInFormData({ google_web_client_id: WEB_CLIENT_ID })
      )
    );
    expect(mockUpdateTenantSignInSettings).not.toHaveBeenCalled();
  });

  it("keeps a stored key, and switching a provider off keeps what it had", async () => {
    mockUpdateTenantSignInSettings.mockResolvedValue({
      ok: true,
      settings: {},
    });

    const { updateTenantSignInSettingsAction } = await import("./actions");
    await updateTenantSignInSettingsAction(
      null,
      signInFormData({
        apple_enabled: "on",
        apple_key_id: "2X9R4HXF34",
        apple_private_key_configured: "1",
        apple_private_key_mode: "keep",
        apple_team_id: "ABCDE12345",
        google_ios_client_id: IOS_CLIENT_ID,
        microsoft_client_id: MICROSOFT_CLIENT_ID,
        credential_microsoft_client_secret_configured: "1",
        credential_microsoft_client_secret_mode: "keep",
      })
    );

    expect(mockUpdateTenantSignInSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({
        apple: expect.objectContaining({
          enabled: true,
          privateKey: { mode: 1, value: "" },
        }),
        google: {
          enabled: false,
          iosClientId: IOS_CLIENT_ID,
          webClientId: "",
        },
        microsoft: {
          clientId: MICROSOFT_CLIENT_ID,
          clientSecret: { mode: 1, value: "" },
          enabled: false,
        },
      }),
      "en"
    );

    await updateTenantSignInSettingsAction(
      null,
      signInFormData({
        apple_private_key_configured: "1",
        apple_private_key_mode: "clear",
        credential_microsoft_client_secret_configured: "1",
        credential_microsoft_client_secret_mode: "clear",
      })
    );

    expect(mockUpdateTenantSignInSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({
        apple: expect.objectContaining({
          enabled: false,
          privateKey: { mode: 3, value: "" },
        }),
        microsoft: expect.objectContaining({
          clientSecret: { mode: 3, value: "" },
        }),
      }),
      "en"
    );
  });

  it("asks for everything an enabled provider needs before saving", async () => {
    const { updateTenantSignInSettingsAction } = await import("./actions");

    const result = await updateTenantSignInSettingsAction(
      null,
      signInFormData({
        apple_enabled: "on",
        apple_private_key_configured: "1",
        apple_private_key_mode: "clear",
        google_enabled: "on",
        microsoft_enabled: "on",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        apple_key_id: "Enter the Key ID to offer Sign in with Apple.",
        apple_private_key:
          "Choose or paste the private key to offer Sign in with Apple.",
        microsoft_client_id:
          "Enter the application (client) ID to offer Sign in with Microsoft.",
        apple_team_id: "Enter the Team ID to offer Sign in with Apple.",
        google_web_client_id:
          "Enter at least one client ID to offer Sign in with Google.",
      },
      message: VALIDATION,
      ok: false,
    });
    expect(mockUpdateTenantSignInSettings).not.toHaveBeenCalled();
  });

  it("refuses a malformed value whether or not its provider is on", async () => {
    const { updateTenantSignInSettingsAction } = await import("./actions");

    const result = await updateTenantSignInSettingsAction(
      null,
      signInFormData({
        apple_key_id: "KEY",
        apple_services_id: "web",
        apple_team_id: "ABCDE-1234",
        google_ios_client_id: "ios.example.com",
        google_web_client_id: WEB_CLIENT_ID,
        microsoft_client_id: "reader-site",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        google_ios_client_id:
          "Enter a client ID ending in .apps.googleusercontent.com, as the Google Cloud console shows it.",
        apple_key_id:
          "Enter the Key ID as ten capital letters and digits, such as 2X9R4HXF34.",
        microsoft_client_id:
          "Enter the application (client) ID as the Microsoft Entra admin center shows it, such as 11111111-2222-3333-4444-555555555555.",
        apple_services_id:
          "Enter the Services ID as two or more dot-separated parts of letters, digits, and hyphens, such as com.example.web.",
        apple_team_id:
          "Enter the Team ID as ten capital letters and digits, such as ABCDE12345.",
      },
      message: VALIDATION,
      ok: false,
    });
    expect(mockUpdateTenantSignInSettings).not.toHaveBeenCalled();
  });

  // A pasted key is held to the bound a chosen file is, counted in UTF-8 bytes:
  // 21,846 three-byte characters are 65,538 bytes in 21,846 UTF-16 code units.
  it.each<{
    files: Record<string, File>;
    kind: string;
    values: Record<string, string>;
  }>([
    {
      files: {
        apple_private_key_file: new File(
          ["x".repeat(64 * 1024 + 1)],
          "AuthKey.p8"
        ),
      },
      kind: "a file",
      values: {},
    },
    {
      files: {},
      kind: "pasted text",
      values: { apple_private_key: "x".repeat(64 * 1024 + 1) },
    },
    {
      files: {},
      kind: "pasted text over the bound only in UTF-8 bytes",
      values: { apple_private_key: "\u3042".repeat(21_846) },
    },
  ])("refuses $kind too large to be a key", async ({ files, values }) => {
    const { updateTenantSignInSettingsAction } = await import("./actions");

    const result = await updateTenantSignInSettingsAction(
      null,
      signInFormData(values, files)
    );

    expect(result).toEqual({
      fieldErrors: { apple_private_key: "That is too large to be a key." },
      message: VALIDATION,
      ok: false,
    });
    expect(mockUpdateTenantSignInSettings).not.toHaveBeenCalled();
  });

  it("refuses text too large to be a client secret", async () => {
    const { updateTenantSignInSettingsAction } = await import("./actions");

    const result = await updateTenantSignInSettingsAction(
      null,
      signInFormData({
        credential_microsoft_client_secret: "x".repeat(64 * 1024 + 1),
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        credential_microsoft_client_secret:
          "That is too large to be a client secret.",
      },
      message: VALIDATION,
      ok: false,
    });
    expect(mockUpdateTenantSignInSettings).not.toHaveBeenCalled();
  });

  it("does not save without a tenant", async () => {
    const { updateTenantSignInSettingsAction } = await import("./actions");

    await expect(
      updateTenantSignInSettingsAction(null, signInFormData({ tenant_id: " " }))
    ).rejects.toThrow("tenant_id is missing or is not a tenant id");
    expect(mockUpdateTenantSignInSettings).not.toHaveBeenCalled();
  });

  it("passes on the fields the API refused and leaves the cache tag alone", async () => {
    const refused = {
      fieldErrors: {
        privateKey:
          "The key was refused. Choose the .p8 file the Apple Developer account issued for Sign in with Apple.",
      },
      message: VALIDATION,
      ok: false,
    };

    mockUpdateTenantSignInSettings.mockResolvedValueOnce(refused);

    const { updateTenantSignInSettingsAction } = await import("./actions");

    const result = await updateTenantSignInSettingsAction(
      null,
      signInFormData({ apple_private_key: "not a key" })
    );

    expect(result).toEqual({
      ...refused,
      fieldErrors: { apple_private_key: refused.fieldErrors.privateKey },
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockAssertSameOrigin.mockRejectedValue(new Error("cross-origin request"));
  });

  it("refuses updateTenantSignInSettingsAction before anything is sent", async () => {
    const { updateTenantSignInSettingsAction } = await import("./actions");

    await expect(
      updateTenantSignInSettingsAction(
        null,
        signInFormData({
          google_enabled: "on",
          google_web_client_id: WEB_CLIENT_ID,
        })
      )
    ).rejects.toThrow("cross-origin request");

    expect(mockUpdateTenantSignInSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});
