import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockGetApi,
  mockListProductsApi,
  mockUpdateApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetApi: vi.fn(),
  mockListProductsApi: vi.fn(),
  mockUpdateApi: vi.fn(),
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
      getTenantStorePaymentSettings: mockGetApi,
      listTenantStoreProducts: mockListProductsApi,
      updateTenantStorePaymentSettings: mockUpdateApi,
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

// AppPurchaseRoute.STORE and AppPurchaseRoute.EXTERNAL_CHECKOUT.
const ROUTE_STORE = 2;
const ROUTE_EXTERNAL_CHECKOUT = 1;

const leakedPrivateKey = "leak-private-key-value";

const rpcSettings = {
  appPurchaseRoute: ROUTE_STORE,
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
    packageName: "",
    ready: false,
    serviceAccountEmail: "",
    serviceAccountKeyConfigured: false,
    serviceAccountKeyHint: "",
  },
};

const screenSettings = {
  appPurchaseRoute: "store",
  appStore: rpcSettings.appStore,
  googlePlay: rpcSettings.googlePlay,
};

const updateInput = {
  appPurchaseRoute: "store",
  appStore: {
    enabled: true,
    issuerId: "57246542-96fe-1a63-e053-0824d011072a",
    keyId: "2X9R4HXF34",
    privateKey: { mode: 2, value: leakedPrivateKey },
  },
  googlePlay: { enabled: false, serviceAccountKey: { mode: 1, value: "" } },
  tenantId: "TENANT001",
} as const;

const fieldViolation = (...fields: string[]) =>
  new ConnectError("rejected", Code.InvalidArgument, undefined, [
    {
      desc: BadRequestSchema,
      value: { fieldViolations: fields.map((field) => ({ field })) },
    },
  ]);

describe("store-payment-settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads both stores and the route under the tenant's tag", async () => {
    mockGetApi.mockResolvedValueOnce({ settings: rpcSettings });

    const { getTenantStorePaymentSettings } =
      await import("./store-payment-settings");

    const result = await getTenantStorePaymentSettings("TENANT001", "en");

    expect(result).toEqual({ ok: true, settings: screenSettings });
    expect(mockGetApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:store-payment-settings"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("keeps a key in the response out of the settings meant for the screen", async () => {
    mockGetApi.mockResolvedValueOnce({
      settings: {
        ...rpcSettings,
        appPurchaseRoute: ROUTE_EXTERNAL_CHECKOUT,
        appStore: { ...rpcSettings.appStore, privateKey: leakedPrivateKey },
      },
    });

    const { getTenantStorePaymentSettings } =
      await import("./store-payment-settings");

    const result = await getTenantStorePaymentSettings("TENANT001", "en");

    expect(JSON.stringify(result)).not.toContain(leakedPrivateKey);
    expect(result.ok && result.settings.appPurchaseRoute).toBe(
      "external_checkout"
    );
  });

  it("asks for a sign-in without a session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { getTenantStorePaymentSettings } =
      await import("./store-payment-settings");

    const result = await getTenantStorePaymentSettings("TENANT001", "en");

    expect(result).toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
      requiresSignIn: true,
    });
    expect(mockGetApi).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("reports a failed read as a message", async () => {
    mockGetApi.mockRejectedValueOnce(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { getTenantStorePaymentSettings } =
      await import("./store-payment-settings");

    const result = await getTenantStorePaymentSettings("TENANT001", "en");

    expect(result).toEqual({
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
    mockGetApi.mockRejectedValueOnce(new ConnectError("boom", Code.Internal));

    const { getTenantStorePaymentSettings } =
      await import("./store-payment-settings");

    await expect(
      getTenantStorePaymentSettings("TENANT001", "en")
    ).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("sends the route as the enum and each key with its mode", async () => {
    mockUpdateApi.mockResolvedValueOnce({ settings: rpcSettings });

    const { updateTenantStorePaymentSettings } =
      await import("./store-payment-settings");

    const result = await updateTenantStorePaymentSettings(updateInput, "en");

    expect(result).toEqual({ ok: true, settings: screenSettings });
    expect(JSON.stringify(result)).not.toContain(leakedPrivateKey);
    expect(mockUpdateApi).toHaveBeenCalledWith(
      {
        appPurchaseRoute: ROUTE_STORE,
        appStore: {
          enabled: true,
          issuerId: "57246542-96fe-1a63-e053-0824d011072a",
          keyId: "2X9R4HXF34",
          privateKey: leakedPrivateKey,
          privateKeyUpdateMode: 2,
        },
        googlePlay: {
          enabled: false,
          serviceAccountKey: "",
          serviceAccountKeyUpdateMode: 1,
        },
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("names each field the API refused in the form's words", async () => {
    mockUpdateApi.mockRejectedValueOnce(
      fieldViolation(
        "app_store.issuer_id",
        "app_store.key_id",
        "app_store.private_key",
        "google_play.service_account_key"
      )
    );

    const { updateTenantStorePaymentSettings } =
      await import("./store-payment-settings");

    const result = await updateTenantStorePaymentSettings(updateInput, "en");

    expect(result).toEqual({
      fieldErrors: {
        issuerId: "Enter the issuer ID as App Store Connect shows it, a UUID.",
        keyId:
          "Enter the key ID as App Store Connect shows it, ten capital letters and digits.",
        privateKey:
          "The private key is not the .p8 file App Store Connect issues.",
        serviceAccountKey:
          "The key is not the JSON key file of a service account.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("puts the store route's refusal on the route", async () => {
    mockUpdateApi.mockRejectedValueOnce(
      new ConnectError(
        "selling through the store requires an enabled store with its key and its app",
        Code.FailedPrecondition
      )
    );

    const { updateTenantStorePaymentSettings } =
      await import("./store-payment-settings");

    const result = await updateTenantStorePaymentSettings(updateInput, "en");

    expect(result).toEqual({
      fieldErrors: {
        appPurchaseRoute:
          "The app can sell through the store only once the App Store or Google Play is ready: turned on, with its key, and with its app named under App links.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it.each([
    {
      count: "1",
      field: "privateKey",
      message:
        "1 subscription sold through the App Store is still billed, and this key reads its renewals, cancellations, and refunds, so it cannot be removed. Turn off Use the App Store to stop selling through it, and remove the key once that subscription has ended.",
      reason: "APP_STORE_SUBSCRIPTIONS_OUTSTANDING",
    },
    {
      count: "4",
      field: "serviceAccountKey",
      message:
        "4 subscriptions sold through Google Play are still billed, and this key reads their renewals, cancellations, and refunds, so it cannot be removed. Turn off Use Google Play to stop selling through it, and remove the key once those subscriptions have ended.",
      reason: "GOOGLE_PLAY_SUBSCRIPTIONS_OUTSTANDING",
    },
  ])(
    "puts the refusal to remove a key that bills subscriptions on that key ($reason)",
    async ({ count, field, message, reason }) => {
      mockUpdateApi.mockRejectedValueOnce(
        new ConnectError(
          "the key cannot be removed while it bills subscriptions",
          Code.FailedPrecondition,
          undefined,
          [
            {
              desc: ErrorInfoSchema,
              value: {
                domain: "publira",
                metadata: { subscription_count: count },
                reason,
              },
            },
          ]
        )
      );

      const { updateTenantStorePaymentSettings } =
        await import("./store-payment-settings");

      const result = await updateTenantStorePaymentSettings(updateInput, "en");

      expect(result).toEqual({
        fieldErrors: { [field]: message },
        message: "Please check the information you entered.",
        ok: false,
      });
    }
  );

  it("does not swallow an error it cannot classify", async () => {
    mockUpdateApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { updateTenantStorePaymentSettings } =
      await import("./store-payment-settings");

    await expect(
      updateTenantStorePaymentSettings(updateInput, "en")
    ).rejects.toThrow(/boom/u);
  });

  it("lists the store products the catalog, the tips, and the plans the app sells need", async () => {
    mockListProductsApi.mockResolvedValueOnce({
      products: [
        {
          currency: "JPY",
          episodeCount: 2,
          price: 300,
          productId: "episode_300",
        },
        {
          currency: "JPY",
          episodeCount: 1,
          price: 500,
          productId: "episode_500",
        },
        {
          currency: "JPY",
          episodeCount: 0,
          price: 100,
          productId: "tip_100",
          tip: true,
        },
      ],
      subscriptionPlans: [
        {
          appStoreProductId: "monthly_pass",
          googlePlayProductId: "",
          id: "018f0e6a-7000-7000-8000-000000000001",
          name: "Monthly pass",
        },
        // A plan the app does not sell is no product to create.
        {
          appStoreProductId: "",
          googlePlayProductId: "",
          id: "018f0e6a-7000-7000-8000-000000000002",
          name: "Web only",
        },
      ],
    });

    const { listTenantStoreProducts } =
      await import("./store-payment-settings");

    const result = await listTenantStoreProducts("TENANT001", "en");

    expect(result).toEqual({
      ok: true,
      products: [
        {
          currency: "JPY",
          episodeCount: 2,
          price: 300,
          productId: "episode_300",
          tip: false,
        },
        {
          currency: "JPY",
          episodeCount: 1,
          price: 500,
          productId: "episode_500",
          tip: false,
        },
        {
          currency: "JPY",
          episodeCount: 0,
          price: 100,
          productId: "tip_100",
          tip: true,
        },
      ],
      subscriptionPlans: [
        expect.objectContaining({
          appStoreProductId: "monthly_pass",
          googlePlayProductId: "",
          name: "Monthly pass",
        }),
      ],
    });
    expect(mockListProductsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("reports a refused product list as a message", async () => {
    mockListProductsApi.mockRejectedValueOnce(
      new ConnectError("admin role required", Code.PermissionDenied)
    );

    const { listTenantStoreProducts } =
      await import("./store-payment-settings");

    const result = await listTenantStoreProducts("TENANT001", "en");

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
      requiresSignIn: false,
    });
  });
});
