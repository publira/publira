import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockGetAccessToken,
  mockGetPaymentProvider,
  mockGetTenantCurrency,
  mockRemoveTenantPaymentProvider,
  mockUpdateTag,
  mockUpdateTenantPaymentSettings,
  mockUpdateTenantPurchaseSettings,
  mockUpdateTenantStorePaymentSettings,
  mockUpdateTenantTipSettings,
  mockUpsertTenantPaymentProvider,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetPaymentProvider: vi.fn(),
  mockGetTenantCurrency: vi.fn(),
  mockRemoveTenantPaymentProvider: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUpdateTenantPaymentSettings: vi.fn(),
  mockUpdateTenantPurchaseSettings: vi.fn(),
  mockUpdateTenantStorePaymentSettings: vi.fn(),
  mockUpdateTenantTipSettings: vi.fn(),
  mockUpsertTenantPaymentProvider: vi.fn(),
}));

vi.mock("#lib/action-messages", async () => {
  const { bindMessages } = await import("@publira/i18n");
  const { sharedCatalog } = await import("@publira/i18n/catalog");

  return {
    getActionLocale: () => Promise.resolve("en"),
    getActionMessages: () =>
      Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
  };
});

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/payment-settings", () => ({
  getPaymentProvider: mockGetPaymentProvider,
  removeTenantPaymentProvider: mockRemoveTenantPaymentProvider,
  tenantPaymentSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:payment-settings`,
  updateTenantPaymentSettings: mockUpdateTenantPaymentSettings,
  upsertTenantPaymentProvider: mockUpsertTenantPaymentProvider,
}));

vi.mock("#lib/tenant-purchase-settings", () => ({
  tenantPurchaseSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:purchase-settings`,
  updateTenantPurchaseSettings: mockUpdateTenantPurchaseSettings,
  updateTenantTipSettings: mockUpdateTenantTipSettings,
}));

vi.mock("#lib/public-api", () => ({
  getTenantCurrency: mockGetTenantCurrency,
  tenantSiteCacheTag: (tenantId: string) => `tenant:${tenantId}:site`,
}));

vi.mock("#lib/store-payment-settings", () => ({
  tenantStorePaymentSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:store-payment-settings`,
  updateTenantStorePaymentSettings: mockUpdateTenantStorePaymentSettings,
}));

const textFormData = (values: Record<string, string>): FormData => {
  const formData = new FormData();

  for (const [name, value] of Object.entries(values)) {
    formData.set(name, value);
  }

  return formData;
};

const storedPaymentSettings = {
  enabled: true,
  fields: [
    { configured: true, hint: "sk_test_••••••••KLMN", name: "secret_key" },
    { configured: true, hint: "whsec_••••••••WXYZ", name: "webhook_secret" },
  ],
  provider: "stripe",
  ready: true,
};

const stripe = {
  currencies: ["JPY", "USD"],
  displayName: "Stripe",
  fields: [
    { name: "secret_key", public: false, required: true, secret: true },
    { name: "webhook_secret", public: false, required: true, secret: true },
  ],
  id: "stripe",
  subscriptions: true,
  webhookPath: "/api/v1/webhook/payment/stripe",
};

const examplePay = {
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
};

const heldProviders = {
  currency: "JPY",
  currencyLocked: false,
  providers: [{ ...storedPaymentSettings, retired: false }],
};

const findProvider = (_tenantId: string, providerId: string) => {
  const provider = [stripe, examplePay].find(
    (candidate) => candidate.id === providerId
  );

  return Promise.resolve(
    provider
      ? { ok: true, provider }
      : { message: "Choose a payment provider.", ok: false }
  );
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("updateTenantPaymentSettingsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetPaymentProvider.mockImplementation(
      (_tenantId: string, providerId: string) => {
        const provider = [stripe, examplePay].find(
          (candidate) => candidate.id === providerId
        );

        return Promise.resolve(
          provider
            ? { ok: true, provider }
            : { message: "Choose a payment provider.", ok: false }
        );
      }
    );
  });

  it("replaces and saves the secrets, then revalidates the cache tag", async () => {
    mockUpdateTenantPaymentSettings.mockResolvedValueOnce({
      ok: true,
      settings: storedPaymentSettings,
    });

    const { updateTenantPaymentSettingsAction } = await import("./actions");

    const result = await updateTenantPaymentSettingsAction(
      null,
      textFormData({
        credential_secret_key: "sk_test_51NEW",
        credential_secret_key_mode: "replace",
        credential_webhook_secret: "whsec_NEW",
        credential_webhook_secret_mode: "replace",
        enabled: "on",
        provider: "stripe",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toEqual({
      message: "The payment settings were saved.",
      ok: true,
    });
    expect(mockGetPaymentProvider).toHaveBeenCalledWith(
      "TENANT001",
      "stripe",
      "en"
    );
    expect(mockUpdateTenantPaymentSettings).toHaveBeenCalledWith(
      {
        currency: "",
        enabled: true,
        fields: [
          { mode: 2, name: "secret_key", value: "sk_test_51NEW" },
          { mode: 2, name: "webhook_secret", value: "whsec_NEW" },
        ],
        provider: "stripe",
        tenantId: "TENANT001",
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      "tenant:TENANT001:payment-settings"
    );
  });

  it("sends a kept or empty secret as unchanged and can still enable an already registered one", async () => {
    mockUpdateTenantPaymentSettings.mockResolvedValueOnce({
      ok: true,
      settings: storedPaymentSettings,
    });

    const { updateTenantPaymentSettingsAction } = await import("./actions");

    const result = await updateTenantPaymentSettingsAction(
      null,
      textFormData({
        credential_secret_key_configured: "1",
        credential_secret_key_mode: "keep",
        credential_webhook_secret: "  ",
        credential_webhook_secret_configured: "1",
        credential_webhook_secret_mode: "replace",
        enabled: "on",
        provider: "stripe",
        tenant_id: "TENANT001",
      })
    );

    expect(result?.ok).toBe(true);
    expect(mockUpdateTenantPaymentSettings).toHaveBeenCalledWith(
      {
        currency: "",
        enabled: true,
        fields: [
          { mode: 1, name: "secret_key", value: "" },
          { mode: 1, name: "webhook_secret", value: "" },
        ],
        provider: "stripe",
        tenantId: "TENANT001",
      },
      "en"
    );
  });

  it("sends only the fields the chosen provider declares, clearing a removed one", async () => {
    mockUpdateTenantPaymentSettings.mockResolvedValueOnce({
      ok: true,
      settings: storedPaymentSettings,
    });

    const { updateTenantPaymentSettingsAction } = await import("./actions");

    await updateTenantPaymentSettingsAction(
      null,
      textFormData({
        credential_public_key: "pk_test_4242",
        credential_public_key_mode: "replace",
        credential_secret_key: "sk_test_EXAMPLE",
        credential_secret_key_mode: "replace",
        credential_webhook_secret: "whsec_STALE",
        credential_webhook_secret_mode: "replace",
        credential_webhook_token_configured: "1",
        credential_webhook_token_mode: "clear",
        enabled: "on",
        provider: "examplepay",
        tenant_id: "TENANT001",
      })
    );

    expect(mockUpdateTenantPaymentSettings).toHaveBeenCalledWith(
      {
        currency: "",
        enabled: true,
        fields: [
          { mode: 2, name: "secret_key", value: "sk_test_EXAMPLE" },
          { mode: 2, name: "public_key", value: "pk_test_4242" },
          { mode: 3, name: "webhook_token", value: "" },
        ],
        provider: "examplepay",
        tenantId: "TENANT001",
      },
      "en"
    );
  });

  it("returns a field error per required credential and skips the API when enabling without them", async () => {
    const { updateTenantPaymentSettingsAction } = await import("./actions");

    const result = await updateTenantPaymentSettingsAction(
      null,
      textFormData({
        credential_public_key_mode: "replace",
        credential_secret_key_mode: "replace",
        credential_webhook_token_mode: "replace",
        enabled: "on",
        provider: "examplepay",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        credential_public_key: "Enter this value to turn payments on.",
        credential_secret_key: "Enter this value to turn payments on.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantPaymentSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("saves a disabled provider with nothing stored", async () => {
    mockUpdateTenantPaymentSettings.mockResolvedValueOnce({
      ok: true,
      settings: storedPaymentSettings,
    });

    const { updateTenantPaymentSettingsAction } = await import("./actions");

    const result = await updateTenantPaymentSettingsAction(
      null,
      textFormData({
        credential_secret_key_mode: "replace",
        credential_webhook_secret_mode: "replace",
        provider: "stripe",
        tenant_id: "TENANT001",
      })
    );

    expect(result?.ok).toBe(true);
  });

  it("saves the currency the provider charges in, then drops the tenant read prices are shown from", async () => {
    mockUpdateTenantPaymentSettings.mockResolvedValueOnce({
      ok: true,
      settings: storedPaymentSettings,
    });

    const { updateTenantPaymentSettingsAction } = await import("./actions");

    const result = await updateTenantPaymentSettingsAction(
      null,
      textFormData({
        credential_secret_key_mode: "replace",
        credential_webhook_secret_mode: "replace",
        currency: "USD",
        provider: "stripe",
        tenant_id: "TENANT001",
      })
    );

    expect(result?.ok).toBe(true);
    expect(mockUpdateTenantPaymentSettings).toHaveBeenCalledWith(
      expect.objectContaining({ currency: "USD", provider: "stripe" }),
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("tenant:TENANT001:site");
  });

  it("refuses a currency the provider does not charge in", async () => {
    const { updateTenantPaymentSettingsAction } = await import("./actions");

    const result = await updateTenantPaymentSettingsAction(
      null,
      textFormData({
        currency: "USD",
        provider: "examplepay",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toEqual({
      fieldErrors: { currency: "Choose a currency the provider charges in." },
      message: expect.any(String),
      ok: false,
    });
    expect(mockUpdateTenantPaymentSettings).not.toHaveBeenCalled();
  });

  it("refuses a provider the server does not register", async () => {
    const { updateTenantPaymentSettingsAction } = await import("./actions");

    const result = await updateTenantPaymentSettingsAction(
      null,
      textFormData({ provider: "unknown", tenant_id: "TENANT001" })
    );

    expect(result).toEqual({
      message: "Choose a payment provider.",
      ok: false,
    });
    expect(mockUpdateTenantPaymentSettings).not.toHaveBeenCalled();
  });

  it("does not save when the tenant id and the provider are missing", async () => {
    const { updateTenantPaymentSettingsAction } = await import("./actions");

    const result = await updateTenantPaymentSettingsAction(
      null,
      textFormData({})
    );

    expect(result).toEqual({
      fieldErrors: {
        provider: "Choose a payment provider.",
        tenantId: "The tenant ID is missing.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockGetPaymentProvider).not.toHaveBeenCalled();
    expect(mockUpdateTenantPaymentSettings).not.toHaveBeenCalled();
  });

  it("returns the message and leaves the cache tag alone when the save fails", async () => {
    mockUpdateTenantPaymentSettings.mockResolvedValueOnce({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });

    const { updateTenantPaymentSettingsAction } = await import("./actions");

    const result = await updateTenantPaymentSettingsAction(
      null,
      textFormData({
        credential_secret_key_mode: "replace",
        credential_webhook_secret_mode: "replace",
        provider: "stripe",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("addTenantPaymentProviderAction and saveTenantPaymentProviderAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetPaymentProvider.mockImplementation(findProvider);
  });

  it("adds a provider beside the others and says so by its name", async () => {
    mockUpsertTenantPaymentProvider.mockResolvedValueOnce({
      held: heldProviders,
      ok: true,
    });

    const { addTenantPaymentProviderAction } = await import("./actions");

    const result = await addTenantPaymentProviderAction(
      null,
      textFormData({
        credential_secret_key: "sk_test_51NEW",
        credential_secret_key_mode: "replace",
        credential_webhook_secret: "whsec_NEW",
        credential_webhook_secret_mode: "replace",
        currency: "JPY",
        enabled: "on",
        provider: "stripe",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toEqual({ message: "Stripe was added.", ok: true });
    expect(mockUpsertTenantPaymentProvider).toHaveBeenCalledWith(
      {
        currency: "JPY",
        enabled: true,
        fields: [
          { mode: 2, name: "secret_key", value: "sk_test_51NEW" },
          { mode: 2, name: "webhook_secret", value: "whsec_NEW" },
        ],
        provider: "stripe",
        tenantId: "TENANT001",
      },
      "en"
    );
    expect(mockUpdateTenantPaymentSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).toHaveBeenCalledWith(
      "tenant:TENANT001:payment-settings"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("tenant:TENANT001:site");
  });

  it("saves one provider the tenant holds and says which", async () => {
    mockUpsertTenantPaymentProvider.mockResolvedValueOnce({
      held: heldProviders,
      ok: true,
    });

    const { saveTenantPaymentProviderAction } = await import("./actions");

    const result = await saveTenantPaymentProviderAction(
      null,
      textFormData({
        credential_secret_key_mode: "keep",
        credential_webhook_secret_mode: "keep",
        provider: "stripe",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toEqual({
      message: "The Stripe settings were saved.",
      ok: true,
    });
    expect(mockUpsertTenantPaymentProvider).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false, provider: "stripe" }),
      "en"
    );
  });

  it("asks for the required credentials before turning a new provider on", async () => {
    const { addTenantPaymentProviderAction } = await import("./actions");

    const result = await addTenantPaymentProviderAction(
      null,
      textFormData({
        credential_secret_key_mode: "replace",
        credential_webhook_secret_mode: "replace",
        enabled: "on",
        provider: "stripe",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toMatchObject({
      fieldErrors: {
        credential_secret_key: "Enter this value to turn payments on.",
        credential_webhook_secret: "Enter this value to turn payments on.",
      },
      ok: false,
    });
    expect(mockUpsertTenantPaymentProvider).not.toHaveBeenCalled();
  });

  it("returns the server's refusal and leaves the cache tag alone", async () => {
    mockUpsertTenantPaymentProvider.mockResolvedValueOnce({
      message:
        'stripe, which the tenant also sells through, does not charge in "KRW"',
      ok: false,
    });

    const { addTenantPaymentProviderAction } = await import("./actions");

    const result = await addTenantPaymentProviderAction(
      null,
      textFormData({
        credential_secret_key_mode: "replace",
        credential_webhook_secret_mode: "replace",
        provider: "stripe",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toEqual({
      message:
        'stripe, which the tenant also sells through, does not charge in "KRW"',
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("removeTenantPaymentProviderAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetPaymentProvider.mockImplementation(findProvider);
  });

  it("removes a provider, keeping it for what it took, and revalidates the cache tag", async () => {
    mockRemoveTenantPaymentProvider.mockResolvedValueOnce({
      held: heldProviders,
      ok: true,
      retired: true,
    });

    const { removeTenantPaymentProviderAction } = await import("./actions");

    const result = await removeTenantPaymentProviderAction(
      null,
      textFormData({ provider: "stripe", tenant_id: "TENANT001" })
    );

    expect(result).toEqual({
      message:
        "Stripe was removed. Its credentials are kept for what it already took.",
      ok: true,
    });
    expect(mockRemoveTenantPaymentProvider).toHaveBeenCalledWith(
      { provider: "stripe", tenantId: "TENANT001" },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      "tenant:TENANT001:payment-settings"
    );
  });

  it("says a removed provider asked to be deleted is kept while it is still needed", async () => {
    mockRemoveTenantPaymentProvider.mockResolvedValueOnce({
      held: heldProviders,
      ok: true,
      retired: true,
    });

    const { removeTenantPaymentProviderAction } = await import("./actions");

    const result = await removeTenantPaymentProviderAction(
      null,
      textFormData({ provider: "stripe", retired: "1", tenant_id: "TENANT001" })
    );

    expect(result).toEqual({
      message:
        "Stripe stays removed: it was removed less than 90 days ago, something it sold in the last year can still be refunded, or it bills a subscription.",
      ok: true,
    });
  });

  it("says the provider was deleted, naming one this build no longer registers by its id", async () => {
    mockRemoveTenantPaymentProvider.mockResolvedValueOnce({
      held: heldProviders,
      ok: true,
      retired: false,
    });

    const { removeTenantPaymentProviderAction } = await import("./actions");

    const result = await removeTenantPaymentProviderAction(
      null,
      textFormData({ provider: "oldpay", retired: "1", tenant_id: "TENANT001" })
    );

    expect(result).toEqual({
      message: "oldpay and its credentials were deleted.",
      ok: true,
    });
  });

  it("returns the message and leaves the cache tag alone when the removal fails", async () => {
    mockRemoveTenantPaymentProvider.mockResolvedValueOnce({
      message: "Could not remove the payment provider. Please try again later.",
      ok: false,
    });

    const { removeTenantPaymentProviderAction } = await import("./actions");

    const result = await removeTenantPaymentProviderAction(
      null,
      textFormData({ provider: "stripe", tenant_id: "TENANT001" })
    );

    expect(result).toEqual({
      message: "Could not remove the payment provider. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updateTenantPurchaseSettingsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const storedPurchaseSettings = {
    appStoreUrl: "https://apps.apple.com/app/id123",
    googlePlayUrl: "",
    purchaseAvailability: "app",
  } as const;

  it("saves the default and the store addresses, then revalidates the cache tag", async () => {
    mockUpdateTenantPurchaseSettings.mockResolvedValueOnce({
      ok: true,
      settings: storedPurchaseSettings,
    });

    const { updateTenantPurchaseSettingsAction } = await import("./actions");

    const result = await updateTenantPurchaseSettingsAction(
      null,
      textFormData({
        app_store_url: " https://apps.apple.com/app/id123 ",
        google_play_url: "",
        purchase_availability: "app",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toEqual({
      message: "Where episodes are sold was saved.",
      ok: true,
    });
    expect(mockUpdateTenantPurchaseSettings).toHaveBeenCalledWith(
      {
        appStoreUrl: "https://apps.apple.com/app/id123",
        googlePlayUrl: "",
        purchaseAvailability: "app",
        tenantId: "TENANT001",
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      "tenant:TENANT001:purchase-settings"
    );
  });

  // The addresses are links the storefront hands a reader, so they are
  // checked before they are saved rather than left to the API alone.
  it("returns a field error for each address that is not an https:// URL and skips the API", async () => {
    const { updateTenantPurchaseSettingsAction } = await import("./actions");

    const result = await updateTenantPurchaseSettingsAction(
      null,
      textFormData({
        // Assembled, because lint refuses the insecure literal outright.
        app_store_url: `${"http"}://apps.apple.com/app/id123`,
        google_play_url: "play.google.com/store/apps/details?id=a.b",
        purchase_availability: "all",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        appStoreUrl:
          "Enter the App Store address as an https:// URL, or leave it empty.",
        googlePlayUrl:
          "Enter the Google Play address as an https:// URL, or leave it empty.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantPurchaseSettings).not.toHaveBeenCalled();
  });

  // Following a level above is what a series or an episode does; the tenant
  // has nothing above it, so it has to name one of the three.
  it("refuses a default that names no surface", async () => {
    const { updateTenantPurchaseSettingsAction } = await import("./actions");

    const result = await updateTenantPurchaseSettingsAction(
      null,
      textFormData({
        app_store_url: "",
        google_play_url: "",
        purchase_availability: "",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        purchaseAvailability: "Choose where episodes are sold.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantPurchaseSettings).not.toHaveBeenCalled();
  });

  it("returns the message and leaves the cache tag alone when the save fails", async () => {
    mockUpdateTenantPurchaseSettings.mockResolvedValueOnce({
      message:
        "Could not save where episodes are sold. Please try again later.",
      ok: false,
    });

    const { updateTenantPurchaseSettingsAction } = await import("./actions");

    const result = await updateTenantPurchaseSettingsAction(
      null,
      textFormData({
        app_store_url: "",
        google_play_url: "",
        purchase_availability: "web",
        tenant_id: "TENANT001",
      })
    );

    expect(result).toEqual({
      message:
        "Could not save where episodes are sold. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const tipFormData = (
  amounts: string[],
  values: Record<string, string> = {}
) => {
  const formData = textFormData({
    tenant_id: "TENANT001",
    tip_amounts_currency: "JPY",
    tips_enabled: "on",
    ...values,
  });

  for (const amount of amounts) {
    formData.append("tip_amounts", amount);
  }

  return formData;
};

describe("updateTenantTipSettingsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetTenantCurrency.mockResolvedValue("JPY");
  });

  it("saves the amounts in ascending order, then revalidates the cache tag", async () => {
    mockUpdateTenantTipSettings.mockResolvedValueOnce({ ok: true });

    const { updateTenantTipSettingsAction } = await import("./actions");

    const result = await updateTenantTipSettingsAction(
      null,
      tipFormData(["1000", "", "100", "300"])
    );

    expect(result).toEqual({
      message: "The tip settings were saved.",
      ok: true,
    });
    expect(mockUpdateTenantTipSettings).toHaveBeenCalledWith(
      {
        tenantId: "TENANT001",
        tips: { amounts: [100, 300, 1000], enabled: true },
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      "tenant:TENANT001:purchase-settings"
    );
  });

  it("keeps the amounts when tips are turned off", async () => {
    mockUpdateTenantTipSettings.mockResolvedValueOnce({ ok: true });

    const { updateTenantTipSettingsAction } = await import("./actions");

    await updateTenantTipSettingsAction(
      null,
      tipFormData(["300"], { tips_enabled: "" })
    );

    expect(mockUpdateTenantTipSettings).toHaveBeenCalledWith(
      { tenantId: "TENANT001", tips: { amounts: [300], enabled: false } },
      "en"
    );
  });

  it.each([
    [
      "a seventh amount",
      ["100", "200", "300", "400", "500", "600", "700"],
      "Enter at most 6 tip amounts.",
    ],
    [
      "a duplicate",
      ["100", "300", "100"],
      '"100" is entered more than once in Tip amounts.',
    ],
    [
      "0",
      ["0", "300"],
      'Enter each tip amount as an amount above 0. "0" is not one.',
    ],
    [
      "no amount while tips are on",
      [""],
      "Enter at least one tip amount to take tips.",
    ],
  ])(
    "refuses %s on the field and skips the API",
    async (_, amounts, message) => {
      const { updateTenantTipSettingsAction } = await import("./actions");

      const result = await updateTenantTipSettingsAction(
        null,
        tipFormData(amounts)
      );

      expect(result).toEqual({
        fieldErrors: { tipAmounts: message },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockUpdateTenantTipSettings).not.toHaveBeenCalled();
    }
  );

  // Amounts typed while the form showed another currency would be stored in
  // the new one as numbers nobody chose.
  it("refuses amounts typed in a currency the tenant no longer sells in", async () => {
    mockGetTenantCurrency.mockResolvedValueOnce("USD");

    const { updateTenantTipSettingsAction } = await import("./actions");

    const result = await updateTenantTipSettingsAction(
      null,
      tipFormData(["100"])
    );

    expect(result).toEqual({
      message:
        "The tenant's currency changed after this form was opened. Reload the page and enter the tip amounts again.",
      ok: false,
    });
    expect(mockUpdateTenantTipSettings).not.toHaveBeenCalled();
  });

  it("puts the API's refusal of the amounts on the field and leaves the cache tag alone", async () => {
    mockUpdateTenantTipSettings.mockResolvedValueOnce({
      message: "Check Tip amounts.",
      ok: false,
      tipAmountsError: "Check Tip amounts.",
    });

    const { updateTenantTipSettingsAction } = await import("./actions");

    const result = await updateTenantTipSettingsAction(
      null,
      tipFormData(["100"])
    );

    expect(result).toEqual({
      fieldErrors: { tipAmounts: "Check Tip amounts." },
      message: "Check Tip amounts.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const APP_STORE_KEY = `-----BEGIN PRIVATE KEY-----
MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg
-----END PRIVATE KEY-----`;

const storedStoreSettings = {
  appPurchaseRoute: "store",
  appStore: {
    bundleIdentifier: "com.example.reader",
    enabled: true,
    issuerId: "57246542-96fe-1a63-e053-0824d011072a",
    keyId: "2X9R4HXF34",
    privateKeyConfigured: true,
    privateKeyHint: "••••••••wIBAQQg",
    ready: true,
  },
  googlePlay: {
    enabled: false,
    packageName: "com.example.reader",
    ready: false,
    serviceAccountEmail: "",
    serviceAccountKeyConfigured: false,
    serviceAccountKeyHint: "",
  },
} as const;

/** The fields of a service account key a form can check before saving. */
const GOOGLE_PLAY_KEY = JSON.stringify({
  client_email: "play@example-app.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\n-----END PRIVATE KEY-----\n",
  project_id: "example-app",
  type: "service_account",
});

const storeFormData = (
  values: Record<string, string>,
  files: Record<string, File> = {}
): FormData => {
  const formData = textFormData({
    app_purchase_route: "external_checkout",
    private_key_configured: "0",
    private_key_mode: "replace",
    service_account_key_configured: "0",
    service_account_key_mode: "replace",
    tenant_id: "TENANT001",
    ...values,
  });

  for (const [name, file] of Object.entries(files)) {
    formData.set(name, file);
  }

  return formData;
};

describe("updateTenantStorePaymentSettingsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("sends the key read from the chosen file, then clears the cache tag", async () => {
    mockUpdateTenantStorePaymentSettings.mockResolvedValueOnce({
      ok: true,
      settings: storedStoreSettings,
    });

    const { updateTenantStorePaymentSettingsAction } =
      await import("./actions");

    const result = await updateTenantStorePaymentSettingsAction(
      null,
      storeFormData(
        {
          app_purchase_route: "store",
          app_store_enabled: "on",
          issuer_id: " 57246542-96fe-1a63-e053-0824d011072a ",
          key_id: "2X9R4HXF34",
          private_key: "ignored when a file is chosen",
        },
        { private_key_file: new File([`${APP_STORE_KEY}\n`], "AuthKey.p8") }
      )
    );

    expect(result).toEqual({
      message: "The in-app purchase settings were saved.",
      ok: true,
    });
    expect(mockUpdateTenantStorePaymentSettings).toHaveBeenCalledWith(
      {
        appPurchaseRoute: "store",
        appStore: {
          enabled: true,
          issuerId: "57246542-96fe-1a63-e053-0824d011072a",
          keyId: "2X9R4HXF34",
          privateKey: { mode: 2, value: APP_STORE_KEY },
        },
        googlePlay: {
          enabled: false,
          serviceAccountKey: { mode: 1, value: "" },
        },
        tenantId: "TENANT001",
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      "tenant:TENANT001:store-payment-settings"
    );
  });

  it("sends pasted text, keeps a stored key, and clears a removed one", async () => {
    mockUpdateTenantStorePaymentSettings.mockResolvedValueOnce({
      ok: true,
      settings: storedStoreSettings,
    });

    const { updateTenantStorePaymentSettingsAction } =
      await import("./actions");

    await updateTenantStorePaymentSettingsAction(
      null,
      storeFormData({
        google_play_enabled: "on",
        private_key_configured: "1",
        private_key_mode: "clear",
        service_account_key: GOOGLE_PLAY_KEY,
      })
    );

    expect(mockUpdateTenantStorePaymentSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        appStore: expect.objectContaining({
          enabled: false,
          privateKey: { mode: 3, value: "" },
        }),
        googlePlay: {
          enabled: true,
          serviceAccountKey: { mode: 2, value: GOOGLE_PLAY_KEY },
        },
      }),
      "en"
    );

    mockUpdateTenantStorePaymentSettings.mockResolvedValueOnce({
      ok: true,
      settings: storedStoreSettings,
    });
    await updateTenantStorePaymentSettingsAction(
      null,
      storeFormData({
        app_store_enabled: "on",
        issuer_id: "57246542-96fe-1a63-e053-0824d011072a",
        key_id: "2X9R4HXF34",
        private_key_configured: "1",
        private_key_mode: "keep",
      })
    );

    expect(mockUpdateTenantStorePaymentSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appStore: expect.objectContaining({
          privateKey: { mode: 1, value: "" },
        }),
      }),
      "en"
    );
  });

  // An opened key box left empty means what it does for every stored secret:
  // the stored key stays, and still counts as the key the store needs.
  it("keeps a stored key whose box was opened and left empty", async () => {
    mockUpdateTenantStorePaymentSettings.mockResolvedValueOnce({
      ok: true,
      settings: storedStoreSettings,
    });

    const { updateTenantStorePaymentSettingsAction } =
      await import("./actions");

    const result = await updateTenantStorePaymentSettingsAction(
      null,
      storeFormData({
        google_play_enabled: "on",
        service_account_key_configured: "1",
        service_account_key_mode: "replace",
      })
    );

    expect(result).toMatchObject({ ok: true });
    expect(mockUpdateTenantStorePaymentSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        googlePlay: {
          enabled: true,
          serviceAccountKey: { mode: 1, value: "" },
        },
      }),
      "en"
    );
  });

  it("asks for every App Store credential and a Google Play key before saving an enabled store", async () => {
    const { updateTenantStorePaymentSettingsAction } =
      await import("./actions");

    const result = await updateTenantStorePaymentSettingsAction(
      null,
      storeFormData({
        app_store_enabled: "on",
        google_play_enabled: "on",
        private_key_configured: "1",
        private_key_mode: "clear",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        issuerId: "Enter the issuer ID.",
        keyId: "Enter the key ID.",
        privateKey: "Choose or paste the private key.",
        serviceAccountKey: "Choose or paste the service account key.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantStorePaymentSettings).not.toHaveBeenCalled();
  });

  it.each<{
    files: Record<string, File>;
    kind: string;
    values: Record<string, string>;
  }>([
    {
      files: {
        private_key_file: new File(["x".repeat(64 * 1024 + 1)], "AuthKey.p8"),
      },
      kind: "a file",
      values: {},
    },
    {
      files: {},
      kind: "pasted text",
      values: { private_key: "x".repeat(64 * 1024 + 1) },
    },
  ])("refuses $kind too large to be a key", async ({ files, values }) => {
    const { updateTenantStorePaymentSettingsAction } =
      await import("./actions");

    const result = await updateTenantStorePaymentSettingsAction(
      null,
      storeFormData(values, files)
    );

    expect(result).toEqual({
      fieldErrors: { privateKey: "That is too large to be a key." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantStorePaymentSettings).not.toHaveBeenCalled();
  });

  // The FCM form refuses the same keys with the same messages, so a key turned
  // away on one screen is not taken on the other.
  it.each<{
    expected: string;
    files: Record<string, File>;
    kind: string;
    values: Record<string, string>;
  }>([
    {
      expected:
        "That is too large to be a service account key. Use the JSON key file downloaded for the service account.",
      files: {
        service_account_key_file: new File(
          ["x".repeat(16 * 1024 + 1)],
          "key.json"
        ),
      },
      kind: "a file too large",
      values: {},
    },
    {
      expected:
        "That is too large to be a service account key. Use the JSON key file downloaded for the service account.",
      files: {},
      kind: "pasted text too large",
      values: {
        service_account_key: `${GOOGLE_PLAY_KEY}${" ".repeat(16 * 1024)}x`,
      },
    },
    {
      expected:
        "That is not JSON. Use the JSON key file downloaded for the service account.",
      files: {
        service_account_key_file: new File(["not json"], "key.json"),
      },
      kind: "a file that is not JSON",
      values: {},
    },
    {
      expected:
        "That is not a service account key. Use the JSON key file downloaded for the service account.",
      files: {},
      kind: "JSON that is not a service account key",
      values: { service_account_key: '{"type":"service_account"}' },
    },
  ])(
    "refuses $kind as the Google Play key",
    async ({ expected, files, values }) => {
      const { updateTenantStorePaymentSettingsAction } =
        await import("./actions");

      const result = await updateTenantStorePaymentSettingsAction(
        null,
        storeFormData(values, files)
      );

      expect(result).toEqual({
        fieldErrors: { serviceAccountKey: expected },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockUpdateTenantStorePaymentSettings).not.toHaveBeenCalled();
    }
  );

  it("passes on the fields the API refused and leaves the cache tag alone", async () => {
    mockUpdateTenantStorePaymentSettings.mockResolvedValueOnce({
      fieldErrors: {
        appPurchaseRoute:
          "The app can sell through the store only once the App Store or Google Play is ready: turned on, with its key, and with its app named under App links.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });

    const { updateTenantStorePaymentSettingsAction } =
      await import("./actions");

    const result = await updateTenantStorePaymentSettingsAction(
      null,
      storeFormData({ app_purchase_route: "store" })
    );

    expect(result).toEqual({
      fieldErrors: {
        appPurchaseRoute:
          "The app can sell through the store only once the App Store or Google Play is ready: turned on, with its key, and with its app named under App links.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

/** What a provider card posts to save Stripe with both secrets replaced. */
const providerFormData = () =>
  textFormData({
    credential_secret_key: "sk_test_51NEW",
    credential_secret_key_mode: "replace",
    credential_webhook_secret: "whsec_NEW",
    credential_webhook_secret_mode: "replace",
    enabled: "on",
    provider: "stripe",
    tenant_id: "TENANT001",
  });

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetPaymentProvider.mockImplementation(findProvider);
    mockGetTenantCurrency.mockResolvedValue("JPY");
    mockAssertSameOrigin.mockRejectedValue(new Error("cross-origin request"));
  });

  it.each([
    [
      "updateTenantPaymentSettingsAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantPaymentSettingsAction(
          null,
          providerFormData()
        ),
    ],
    [
      "addTenantPaymentProviderAction",
      async (actions: typeof import("./actions")) =>
        await actions.addTenantPaymentProviderAction(null, providerFormData()),
    ],
    [
      "saveTenantPaymentProviderAction",
      async (actions: typeof import("./actions")) =>
        await actions.saveTenantPaymentProviderAction(null, providerFormData()),
    ],
    [
      "removeTenantPaymentProviderAction",
      async (actions: typeof import("./actions")) =>
        await actions.removeTenantPaymentProviderAction(
          null,
          textFormData({ provider: "stripe", tenant_id: "TENANT001" })
        ),
    ],
    [
      "updateTenantPurchaseSettingsAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantPurchaseSettingsAction(
          null,
          textFormData({
            app_store_url: "https://apps.apple.com/app/id123",
            google_play_url: "",
            purchase_availability: "app",
            tenant_id: "TENANT001",
          })
        ),
    ],
    [
      "updateTenantTipSettingsAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantTipSettingsAction(
          null,
          tipFormData(["100", "300"])
        ),
    ],
    [
      "updateTenantStorePaymentSettingsAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantStorePaymentSettingsAction(
          null,
          storeFormData({})
        ),
    ],
  ])("%s is refused before anything is sent", async (_name, run) => {
    await expect(run(await import("./actions"))).rejects.toThrow(
      "cross-origin request"
    );

    expect(mockUpdateTenantPaymentSettings).not.toHaveBeenCalled();
    expect(mockUpsertTenantPaymentProvider).not.toHaveBeenCalled();
    expect(mockRemoveTenantPaymentProvider).not.toHaveBeenCalled();
    expect(mockUpdateTenantPurchaseSettings).not.toHaveBeenCalled();
    expect(mockUpdateTenantTipSettings).not.toHaveBeenCalled();
    expect(mockUpdateTenantStorePaymentSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});
