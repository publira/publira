import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMessagesFor } from "./messages";
import {
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "./secret-update";
import {
  settingsErrorInfo,
  settingsFieldViolation,
  unstructuredSettingsError,
} from "./settings-error.test-helpers";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockGetTenantPaymentSettingsApi,
  mockListPaymentProvidersApi,
  mockListTenantPaymentProvidersApi,
  mockRemoveTenantPaymentProviderApi,
  mockUpdateTenantPaymentSettingsApi,
  mockUpsertTenantPaymentProviderApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantPaymentSettingsApi: vi.fn(),
  mockListPaymentProvidersApi: vi.fn(),
  mockListTenantPaymentProvidersApi: vi.fn(),
  mockRemoveTenantPaymentProviderApi: vi.fn(),
  mockUpdateTenantPaymentSettingsApi: vi.fn(),
  mockUpsertTenantPaymentProviderApi: vi.fn(),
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
    paymentSettings: {
      getTenantPaymentSettings: mockGetTenantPaymentSettingsApi,
      listPaymentProviders: mockListPaymentProvidersApi,
      listTenantPaymentProviders: mockListTenantPaymentProvidersApi,
      removeTenantPaymentProvider: mockRemoveTenantPaymentProviderApi,
      updateTenantPaymentSettings: mockUpdateTenantPaymentSettingsApi,
      upsertTenantPaymentProvider: mockUpsertTenantPaymentProviderApi,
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

const rpcSettings = {
  currency: "USD",
  currencyLocked: true,
  enabled: true,
  fields: [
    {
      configured: true,
      hint: "sk_test_••••••••KLMN",
      name: "secret_key",
      publicValue: "",
    },
    {
      configured: true,
      hint: "whsec_••••••••WXYZ",
      name: "webhook_secret",
      publicValue: "",
    },
  ],
  provider: "stripe",
  ready: true,
};

const publicSettings = {
  currency: "USD",
  currencyLocked: true,
  enabled: true,
  fields: [
    { configured: true, hint: "sk_test_••••••••KLMN", name: "secret_key" },
    { configured: true, hint: "whsec_••••••••WXYZ", name: "webhook_secret" },
  ],
  provider: "stripe",
  ready: true,
};

const rpcProviders = [
  {
    currencies: ["JPY"],
    displayName: "Example Pay",
    fields: [
      { name: "secret_key", public: false, required: true, secret: true },
      { name: "public_key", public: true, required: true, secret: false },
      { name: "webhook_token", public: false, required: false, secret: true },
    ],
    id: "examplepay",
    subscriptions: false,
    webhookPath: "/api/v1/webhook/payment/examplepay",
  },
  {
    currencies: ["JPY", "USD"],
    displayName: "Stripe",
    fields: [
      { name: "secret_key", public: false, required: true, secret: true },
      { name: "webhook_secret", public: false, required: true, secret: true },
    ],
    id: "stripe",
    subscriptions: true,
    webhookPath: "/api/v1/webhook/payment/stripe",
  },
];

/** What the reads and writes of the providers a tenant holds answer. */
const rpcHeld = {
  currency: "JPY",
  currencyLocked: false,
  providers: [
    {
      enabled: true,
      fields: rpcSettings.fields,
      provider: "stripe",
      ready: true,
      retired: false,
    },
    {
      enabled: false,
      fields: [
        {
          configured: true,
          hint: "sk_test_••••••••ABCD",
          name: "secret_key",
          publicValue: "",
        },
      ],
      provider: "payjp",
      ready: false,
      retired: true,
    },
  ],
};

const publicHeld = {
  currency: "JPY",
  currencyLocked: false,
  providers: [
    {
      enabled: true,
      fields: publicSettings.fields,
      provider: "stripe",
      ready: true,
      retired: false,
    },
    {
      enabled: false,
      fields: [
        { configured: true, hint: "sk_test_••••••••ABCD", name: "secret_key" },
      ],
      provider: "payjp",
      ready: false,
      retired: true,
    },
  ],
};

const leakedSecretKey = "leak-secret-key-value";
const leakedWebhookSecret = "leak-webhook-secret-value";

describe("payment-settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("localizes an unstructured refusal when loading the settings", async () => {
    mockGetTenantPaymentSettingsApi.mockRejectedValueOnce(
      unstructuredSettingsError(Code.InvalidArgument)
    );

    const { getTenantPaymentSettings } = await import("./payment-settings");
    const t = await getMessagesFor("ja");

    await expect(
      getTenantPaymentSettings("TENANT001", "ja")
    ).resolves.toMatchObject({
      message: t("errors.rpc.invalid-argument"),
      ok: false,
    });
  });

  it("returns only the settings that may be exposed on a successful fetch", async () => {
    mockGetTenantPaymentSettingsApi.mockResolvedValueOnce({
      settings: rpcSettings,
    });

    const { getTenantPaymentSettings } = await import("./payment-settings");

    const result = await getTenantPaymentSettings("TENANT001", "en");

    expect(result).toEqual({ ok: true, settings: publicSettings });
    expect(mockGetTenantPaymentSettingsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:payment-settings"
    );
    // The inherited currency and its lock change without this app.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
  });

  it("keeps a plaintext secret in the response out of the settings meant for the screen", async () => {
    mockGetTenantPaymentSettingsApi.mockResolvedValueOnce({
      settings: {
        ...rpcSettings,
        fields: rpcSettings.fields.map((field) => ({
          ...field,
          value:
            field.name === "secret_key" ? leakedSecretKey : leakedWebhookSecret,
        })),
        secretKey: leakedSecretKey,
        webhookSecret: leakedWebhookSecret,
      },
    });

    const { getTenantPaymentSettings } = await import("./payment-settings");

    const result = await getTenantPaymentSettings("TENANT001", "en");

    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain(leakedSecretKey);
    expect(JSON.stringify(result)).not.toContain(leakedWebhookSecret);

    if (result.ok) {
      expect(result.settings.fields[0]).toEqual({
        configured: true,
        hint: "sk_test_••••••••KLMN",
        name: "secret_key",
      });
      expect(result.settings).not.toHaveProperty("secretKey");
      expect(result.settings).not.toHaveProperty("webhookSecret");
    }
  });

  it("reads a tenant that has saved nothing as no provider and no fields", async () => {
    mockGetTenantPaymentSettingsApi.mockResolvedValueOnce({
      settings: { enabled: false, fields: [], provider: "", ready: false },
    });

    const { getTenantPaymentSettings } = await import("./payment-settings");

    const result = await getTenantPaymentSettings("TENANT001", "en");

    expect(result).toEqual({
      ok: true,
      settings: {
        currency: "",
        currencyLocked: false,
        enabled: false,
        fields: [],
        provider: "",
        ready: false,
      },
    });
  });

  it("returns an error when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { getTenantPaymentSettings } = await import("./payment-settings");

    const result = await getTenantPaymentSettings("TENANT001", "en");

    expect(result).toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
      requiresSignIn: true,
    });
    expect(mockGetTenantPaymentSettingsApi).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("returns the shared permission error message without the permission", async () => {
    mockGetTenantPaymentSettingsApi.mockRejectedValueOnce(
      new ConnectError("admin role required", Code.PermissionDenied)
    );

    const { getTenantPaymentSettings } = await import("./payment-settings");

    const result = await getTenantPaymentSettings("TENANT001", "en");

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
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
    mockGetTenantPaymentSettingsApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantPaymentSettings } = await import("./payment-settings");

    await expect(getTenantPaymentSettings("TENANT001", "en")).rejects.toThrow(
      Error
    );
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("returns the public view and keeps no plaintext on a successful update", async () => {
    mockUpdateTenantPaymentSettingsApi.mockResolvedValueOnce({
      settings: rpcSettings,
    });

    const { updateTenantPaymentSettings } = await import("./payment-settings");

    const result = await updateTenantPaymentSettings(
      {
        currency: "",
        enabled: true,
        fields: [
          {
            mode: SECRET_UPDATE_MODE_REPLACE,
            name: "secret_key",
            value: leakedSecretKey,
          },
          {
            mode: SECRET_UPDATE_MODE_REPLACE,
            name: "webhook_secret",
            value: leakedWebhookSecret,
          },
        ],
        provider: "stripe",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({ ok: true, settings: publicSettings });
    expect(JSON.stringify(result)).not.toContain(leakedSecretKey);
    expect(JSON.stringify(result)).not.toContain(leakedWebhookSecret);
    expect(mockUpdateTenantPaymentSettingsApi).toHaveBeenCalledWith(
      {
        currency: "",
        enabled: true,
        fields: [
          {
            mode: SECRET_UPDATE_MODE_REPLACE,
            name: "secret_key",
            value: leakedSecretKey,
          },
          {
            mode: SECRET_UPDATE_MODE_REPLACE,
            name: "webhook_secret",
            value: leakedWebhookSecret,
          },
        ],
        provider: "stripe",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "missing credentials",
      settingsFieldViolation("fields", "CREDENTIAL_REQUIRED"),
      "admin.settings.payment.validation.credentials_required",
    ],
    [
      "invalid credentials",
      settingsFieldViolation("fields"),
      "admin.settings.payment.validation.credentials_invalid",
    ],
    [
      "invalid provider",
      settingsFieldViolation("provider"),
      "admin.settings.payment.validation.provider_invalid",
    ],
    [
      "unsupported currency",
      settingsFieldViolation("currency"),
      "admin.settings.payment.validation.currency_invalid",
    ],
    [
      "locked currency",
      settingsErrorInfo("TENANT_CURRENCY_LOCKED"),
      "admin.settings.payment.currency_locked",
    ],
    [
      "unavailable encryption",
      settingsErrorInfo("SECRET_ENCRYPTION_UNAVAILABLE"),
      "admin.errors.secret_encryption_unavailable",
    ],
    [
      "unstructured validation",
      unstructuredSettingsError(Code.InvalidArgument),
      "errors.rpc.invalid-argument",
    ],
    [
      "unstructured precondition",
      unstructuredSettingsError(Code.FailedPrecondition),
      "admin.settings.payment.save_failed",
    ],
  ] as const)(
    "localizes a refused payment settings save for %s",
    async (_name, error, key) => {
      mockUpdateTenantPaymentSettingsApi.mockRejectedValueOnce(error);

      const { updateTenantPaymentSettings } =
        await import("./payment-settings");

      const t = await getMessagesFor("ja");

      await expect(
        updateTenantPaymentSettings(
          {
            currency: "JPY",
            enabled: true,
            fields: [],
            provider: "stripe",
            tenantId: "TENANT001",
          },
          "ja"
        )
      ).resolves.toEqual({ message: t(key), ok: false });
    }
  );

  it("returns the shared permission error message for an update without the permission", async () => {
    mockUpdateTenantPaymentSettingsApi.mockRejectedValueOnce(
      new ConnectError("admin role required", Code.PermissionDenied)
    );

    const { updateTenantPaymentSettings } = await import("./payment-settings");

    const result = await updateTenantPaymentSettings(
      {
        currency: "",
        enabled: false,
        fields: [
          { mode: SECRET_UPDATE_MODE_UNCHANGED, name: "secret_key", value: "" },
          {
            mode: SECRET_UPDATE_MODE_UNCHANGED,
            name: "webhook_secret",
            value: "",
          },
        ],
        provider: "stripe",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });

  it("lists the registered providers with the fields each declares", async () => {
    mockListPaymentProvidersApi.mockResolvedValueOnce({
      providers: rpcProviders,
    });

    const { listPaymentProviders } = await import("./payment-settings");

    const result = await listPaymentProviders("TENANT001", "en");

    expect(result).toEqual({
      ok: true,
      providers: rpcProviders,
    });
    expect(mockListPaymentProvidersApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:payment-settings"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("reports a provider list the API refuses as a message", async () => {
    mockListPaymentProvidersApi.mockRejectedValueOnce(
      new ConnectError("admin role required", Code.PermissionDenied)
    );

    const { listPaymentProviders } = await import("./payment-settings");

    const result = await listPaymentProviders("TENANT001", "en");

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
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
  it("throws an error it cannot classify from the provider list only outside the cache scope", async () => {
    mockListPaymentProvidersApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { listPaymentProviders } = await import("./payment-settings");

    await expect(listPaymentProviders("TENANT001", "en")).rejects.toThrow(
      Error
    );
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("asks for a sign-in before listing providers without a session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { listPaymentProviders } = await import("./payment-settings");

    const result = await listPaymentProviders("TENANT001", "en");

    expect(result).toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
      requiresSignIn: true,
    });
    expect(mockListPaymentProvidersApi).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("finds the declaration of the provider a save names", async () => {
    mockListPaymentProvidersApi.mockResolvedValueOnce({
      providers: rpcProviders,
    });

    const { getPaymentProvider } = await import("./payment-settings");

    const result = await getPaymentProvider("TENANT001", "examplepay", "en");

    expect(result).toEqual({ ok: true, provider: rpcProviders[0] });
  });

  it("refuses a provider the server does not register", async () => {
    mockListPaymentProvidersApi.mockResolvedValueOnce({
      providers: rpcProviders,
    });

    const { getPaymentProvider } = await import("./payment-settings");

    const result = await getPaymentProvider("TENANT001", "unknown", "en");

    expect(result).toEqual({
      message: "Choose a payment provider.",
      ok: false,
    });
  });

  it("lists every provider the tenant holds, removed ones included, without their secrets", async () => {
    mockListTenantPaymentProvidersApi.mockResolvedValueOnce(rpcHeld);

    const { listTenantPaymentProviders } = await import("./payment-settings");

    const result = await listTenantPaymentProviders("TENANT001", "en");

    expect(result).toEqual({ held: publicHeld, ok: true });
    expect(mockListTenantPaymentProvidersApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:payment-settings"
    );
  });

  it("says a server of the release before cannot list the providers, rather than failing", async () => {
    mockListTenantPaymentProvidersApi.mockRejectedValueOnce(
      new ConnectError("not implemented", Code.Unimplemented)
    );

    const { listTenantPaymentProviders } = await import("./payment-settings");

    const result = await listTenantPaymentProviders("TENANT001", "en");

    expect(result).toEqual({
      message: "Could not load the payment settings. Please try again later.",
      ok: false,
      unsupported: true,
    });
  });

  it("saves one provider and answers every provider the tenant holds", async () => {
    mockUpsertTenantPaymentProviderApi.mockResolvedValueOnce(rpcHeld);

    const { upsertTenantPaymentProvider } = await import("./payment-settings");

    const input = {
      currency: "",
      enabled: true,
      fields: [
        {
          mode: SECRET_UPDATE_MODE_REPLACE,
          name: "secret_key",
          value: leakedSecretKey,
        },
      ],
      provider: "stripe",
      tenantId: "TENANT001",
    };

    const result = await upsertTenantPaymentProvider(input, "en");

    expect(result).toEqual({ held: publicHeld, ok: true });
    expect(JSON.stringify(result)).not.toContain(leakedSecretKey);
    expect(mockUpsertTenantPaymentProviderApi).toHaveBeenCalledWith(
      {
        currency: "",
        enabled: true,
        fields: input.fields,
        provider: "stripe",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("localizes a provider's unsupported currency", async () => {
    mockUpsertTenantPaymentProviderApi.mockRejectedValueOnce(
      settingsFieldViolation("currency")
    );

    const { upsertTenantPaymentProvider } = await import("./payment-settings");

    const t = await getMessagesFor("ja");

    await expect(
      upsertTenantPaymentProvider(
        {
          currency: "KRW",
          enabled: true,
          fields: [],
          provider: "payjp",
          tenantId: "TENANT001",
        },
        "ja"
      )
    ).resolves.toEqual({
      message: t("admin.settings.payment.validation.currency_invalid"),
      ok: false,
    });
  });

  it("localizes a provider that is no longer held", async () => {
    mockRemoveTenantPaymentProviderApi.mockRejectedValueOnce(
      settingsFieldViolation("provider", "", Code.NotFound)
    );
    const { removeTenantPaymentProvider } = await import("./payment-settings");

    const t = await getMessagesFor("ja");

    await expect(
      removeTenantPaymentProvider(
        { provider: "stripe", tenantId: "TENANT001" },
        "ja"
      )
    ).resolves.toEqual({
      message: t("admin.settings.payment.validation.provider_not_held"),
      ok: false,
    });
  });

  it("removes a provider and says whether the tenant still holds it", async () => {
    mockRemoveTenantPaymentProviderApi.mockResolvedValueOnce({
      ...rpcHeld,
      retired: true,
    });

    const { removeTenantPaymentProvider } = await import("./payment-settings");

    const result = await removeTenantPaymentProvider(
      { provider: "payjp", tenantId: " TENANT001 " },
      "en"
    );

    expect(result).toEqual({ held: publicHeld, ok: true, retired: true });
    expect(mockRemoveTenantPaymentProviderApi).toHaveBeenCalledWith(
      { provider: "payjp", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("reports a removal of a provider the tenant does not hold as a message", async () => {
    mockRemoveTenantPaymentProviderApi.mockRejectedValueOnce(
      new ConnectError("payment provider not found", Code.NotFound)
    );

    const { removeTenantPaymentProvider } = await import("./payment-settings");

    const result = await removeTenantPaymentProvider(
      { provider: "payjp", tenantId: "TENANT001" },
      "en"
    );

    expect(result.ok).toBe(false);
  });

  it("tenantPaymentSettingsCacheTag normalizes the tenant id", async () => {
    const { tenantPaymentSettingsCacheTag } =
      await import("./payment-settings");

    expect(tenantPaymentSettingsCacheTag("  TENANT001 ")).toBe(
      "tenant:TENANT001:payment-settings"
    );
  });
});
