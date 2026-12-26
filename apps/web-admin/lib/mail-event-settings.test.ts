import { inspect } from "node:util";

import { Code, ConnectError } from "@publira/api-client/errors";
import {
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMessagesFor } from "./messages";
import type { AdminMessageAccessor } from "./messages";
import {
  settingsErrorInfo,
  settingsFieldViolation,
  unstructuredSettingsError,
} from "./settings-error.test-helpers";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockGetTenantMailEventSettingsApi,
  mockListMailEventProvidersApi,
  mockUpdateTenantMailEventSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantMailEventSettingsApi: vi.fn(),
  mockListMailEventProvidersApi: vi.fn(),
  mockUpdateTenantMailEventSettingsApi: vi.fn(),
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
    mailEventSettings: {
      getTenantMailEventSettings: mockGetTenantMailEventSettingsApi,
      listMailEventProviders: mockListMailEventProvidersApi,
      updateTenantMailEventSettings: mockUpdateTenantMailEventSettingsApi,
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

const TOPIC_ARN = "arn:aws:sns:us-east-1:123456789012:publira-mail-events";

const publicSettings = {
  enabled: true,
  fields: [
    { configured: true, hint: "to••••••••KLMN", name: "webhook_token" },
    { configured: true, hint: TOPIC_ARN, name: "topic_arn" },
  ],
  provider: "ses",
  ready: true,
  revision: 3n,
};

const rpcProviders = [
  {
    displayName: "Mailgun",
    fields: [{ name: "webhook_signing_key", required: true, secret: true }],
    id: "mailgun",
    webhookPath: "/api/v1/webhook/mail-events/mailgun",
  },
  {
    displayName: "Amazon SES",
    fields: [
      { name: "webhook_token", required: true, secret: true },
      { name: "topic_arn", required: true, secret: false },
    ],
    id: "ses",
    webhookPath: "/api/v1/webhook/mail-events/ses",
  },
];

const leakedToken = "a-webhook-token-of-32-characters";

const updateInput = {
  enabled: true,
  expectedRevision: 2n,
  fields: [
    {
      mode: SECRET_UPDATE_MODE_REPLACE,
      name: "webhook_token",
      value: leakedToken,
    },
    { mode: SECRET_UPDATE_MODE_UNCHANGED, name: "topic_arn", value: "" },
  ],
  provider: "ses",
  tenantId: "TENANT001",
};

describe("mail-event-settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("localizes an unstructured refusal when loading the settings", async () => {
    mockGetTenantMailEventSettingsApi.mockRejectedValueOnce(
      unstructuredSettingsError(Code.InvalidArgument)
    );

    const { getTenantMailEventSettings } =
      await import("./mail-event-settings");

    const t = await getMessagesFor("ja");

    await expect(
      getTenantMailEventSettings("TENANT001", "ja")
    ).resolves.toMatchObject({
      message: t("errors.rpc.invalid-argument"),
      ok: false,
    });
  });

  it("reads the settings the screen may show under the tenant's tag", async () => {
    mockGetTenantMailEventSettingsApi.mockResolvedValueOnce({
      settings: {
        ...publicSettings,
        fields: publicSettings.fields.map((field) => ({
          ...field,
          value: leakedToken,
        })),
      },
    });

    const { getTenantMailEventSettings } =
      await import("./mail-event-settings");

    const result = await getTenantMailEventSettings("TENANT001", "en");

    expect(result).toEqual({ ok: true, settings: publicSettings });
    expect(inspect(result, { depth: null })).not.toContain(leakedToken);
    expect(mockGetTenantMailEventSettingsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:mail-event-settings"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("reads a tenant that has saved nothing as the empty settings", async () => {
    mockGetTenantMailEventSettingsApi.mockResolvedValueOnce({
      settings: {
        enabled: false,
        fields: [],
        provider: "",
        ready: false,
        revision: 0n,
      },
    });

    const { getTenantMailEventSettings } =
      await import("./mail-event-settings");

    const result = await getTenantMailEventSettings("TENANT001", "en");

    expect(result).toEqual({
      ok: true,
      settings: {
        enabled: false,
        fields: [],
        provider: "",
        ready: false,
        revision: 0n,
      },
    });
  });

  it("asks for a sign-in without a session and caches nothing", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { getTenantMailEventSettings } =
      await import("./mail-event-settings");

    const result = await getTenantMailEventSettings("TENANT001", "en");

    expect(result).toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
      requiresSignIn: true,
    });
    expect(mockGetTenantMailEventSettingsApi).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantMailEventSettingsApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );
    mockListMailEventProvidersApi.mockRejectedValueOnce(
      new TypeError("not an RPC error")
    );

    const { getTenantMailEventSettings, listMailEventProviders } =
      await import("./mail-event-settings");

    await expect(getTenantMailEventSettings("TENANT001", "en")).rejects.toThrow(
      Error
    );
    await expect(listMailEventProviders("TENANT001", "en")).rejects.toThrow(
      Error
    );
    expect(mockCacheLife).toHaveBeenCalledTimes(2);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("reports an unreachable API as a message rather than throwing", async () => {
    mockGetTenantMailEventSettingsApi.mockRejectedValueOnce(
      new ConnectError("connection refused", Code.Unavailable)
    );

    const { getTenantMailEventSettings } =
      await import("./mail-event-settings");

    const result = await getTenantMailEventSettings("TENANT001", "en");

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("unexpected");
  });

  it("lists the registered providers with the fields each declares", async () => {
    mockListMailEventProvidersApi.mockResolvedValueOnce({
      providers: rpcProviders,
    });

    const { listMailEventProviders } = await import("./mail-event-settings");

    const result = await listMailEventProviders("TENANT001", "en");

    expect(result).toEqual({ ok: true, providers: rpcProviders });
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:mail-event-settings"
    );
  });

  it("answers the declaration of a registered provider and refuses another", async () => {
    mockListMailEventProvidersApi.mockResolvedValue({
      providers: rpcProviders,
    });

    const { getMailEventProvider } = await import("./mail-event-settings");

    expect(await getMailEventProvider("TENANT001", "ses", "en")).toEqual({
      ok: true,
      provider: rpcProviders[1],
    });
    expect(
      await getMailEventProvider("TENANT001", "examplemail", "en")
    ).toEqual({ message: "Choose a mail provider.", ok: false });
  });

  it("sends the update and answers the public view without the plaintext", async () => {
    mockUpdateTenantMailEventSettingsApi.mockResolvedValueOnce({
      settings: {
        ...publicSettings,
        fields: publicSettings.fields.map((field) => ({
          ...field,
          value: leakedToken,
        })),
      },
    });

    const { updateTenantMailEventSettings } =
      await import("./mail-event-settings");

    const result = await updateTenantMailEventSettings(updateInput, "en");

    expect(result).toEqual({ ok: true, settings: publicSettings });
    expect(inspect(result, { depth: null })).not.toContain(leakedToken);
    expect(mockUpdateTenantMailEventSettingsApi).toHaveBeenCalledWith(
      {
        enabled: true,
        expectedRevision: 2n,
        fields: updateInput.fields,
        provider: "ses",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "missing credentials",
      settingsFieldViolation("fields", "CREDENTIAL_REQUIRED"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.mail_events.validation.credentials_required"),
    ],
    [
      "short credentials",
      settingsFieldViolation("fields", "CREDENTIAL_TOO_SHORT"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.mail_events.validation.credentials_too_short"),
    ],
    [
      "invalid credentials",
      settingsFieldViolation("fields"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.mail_events.validation.credentials_invalid"),
    ],
    [
      "invalid provider",
      settingsFieldViolation("provider"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.mail_events.validation.provider_invalid"),
    ],
    [
      "a revision another save moved past",
      settingsErrorInfo("TENANT_SETTINGS_CHANGED"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.mail_events.save_conflict"),
    ],
    [
      "unavailable encryption",
      settingsErrorInfo("SECRET_ENCRYPTION_UNAVAILABLE"),
      (t: AdminMessageAccessor) =>
        t("admin.errors.secret_encryption_unavailable"),
    ],
    [
      "unstructured validation",
      unstructuredSettingsError(Code.InvalidArgument),
      (t: AdminMessageAccessor) => t("errors.rpc.invalid-argument"),
    ],
    [
      "unstructured precondition",
      unstructuredSettingsError(Code.FailedPrecondition),
      (t: AdminMessageAccessor) => t("admin.settings.mail_events.save_failed"),
    ],
  ] as const)(
    "localizes a refused mail event settings save for %s",
    async (_name, error, message) => {
      mockUpdateTenantMailEventSettingsApi.mockRejectedValueOnce(error);

      const { updateTenantMailEventSettings } =
        await import("./mail-event-settings");

      const t = await getMessagesFor("ja");

      await expect(
        updateTenantMailEventSettings(updateInput, "ja")
      ).resolves.toEqual({ message: message(t), ok: false });
    }
  );
});
