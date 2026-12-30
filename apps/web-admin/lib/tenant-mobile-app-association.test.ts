import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockVerifyAdminPageSession } = vi.hoisted(() => ({
  mockVerifyAdminPageSession: vi.fn(() =>
    Promise.resolve({ locale: "en" as const, tenantId: "TENANT001" })
  ),
}));

vi.mock("./admin-page-session", () => ({
  verifyAdminPageSession: mockVerifyAdminPageSession,
}));

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockGetTenantMobileAppAssociationApi,
  mockUpdateTenantMobileAppAssociationApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantMobileAppAssociationApi: vi.fn(),
  mockUpdateTenantMobileAppAssociationApi: vi.fn(),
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
      getTenantMobileAppAssociation: mockGetTenantMobileAppAssociationApi,
      updateTenantMobileAppAssociation: mockUpdateTenantMobileAppAssociationApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const FINGERPRINT_A = Array.from({ length: 32 }, () => "AA").join(":");
const FINGERPRINT_B = Array.from({ length: 32 }, () => "BB").join(":");

const fieldViolation = (field: string) =>
  new ConnectError("rejected", Code.InvalidArgument, undefined, [
    { desc: BadRequestSchema, value: { fieldViolations: [{ field }] } },
  ]);

describe("tenant-mobile-app-association", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads both platforms under the tenant's tag", async () => {
    mockGetTenantMobileAppAssociationApi.mockResolvedValueOnce({
      association: {
        android: {
          applicationId: "com.example.reader",
          sha256CertFingerprints: [FINGERPRINT_A, FINGERPRINT_B],
        },
        ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
      },
    });

    const { getTenantMobileAppAssociation } =
      await import("./tenant-mobile-app-association");

    const result = await getTenantMobileAppAssociation();

    expect(result).toEqual({
      association: {
        android: {
          applicationId: "com.example.reader",
          sha256CertFingerprints: [FINGERPRINT_A, FINGERPRINT_B],
        },
        ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
      },
      ok: true,
    });
    expect(mockGetTenantMobileAppAssociationApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:console-mobile-app-association"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("confirms the operator of the screen's tenant before getTenantMobileAppAssociation reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getTenantMobileAppAssociation } =
      await import("./tenant-mobile-app-association");

    await expect(getTenantMobileAppAssociation()).rejects.toBe(redirect);
    expect(mockGetTenantMobileAppAssociationApi).not.toHaveBeenCalled();
  });

  it("reads a tenant with no app as having neither platform", async () => {
    mockGetTenantMobileAppAssociationApi.mockResolvedValueOnce({
      association: {},
    });

    const { getTenantMobileAppAssociation } =
      await import("./tenant-mobile-app-association");

    const result = await getTenantMobileAppAssociation();

    expect(result).toEqual({
      association: { android: undefined, ios: undefined },
      ok: true,
    });
  });

  it("reports a read the API could not answer", async () => {
    mockGetTenantMobileAppAssociationApi.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );

    const { getTenantMobileAppAssociation } =
      await import("./tenant-mobile-app-association");

    const result = await getTenantMobileAppAssociation();

    expect(result).toMatchObject({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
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
    mockGetTenantMobileAppAssociationApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantMobileAppAssociation } =
      await import("./tenant-mobile-app-association");

    await expect(getTenantMobileAppAssociation()).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("writes an absent platform as absent, which clears it", async () => {
    mockUpdateTenantMobileAppAssociationApi.mockResolvedValueOnce({
      association: {
        ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
      },
    });

    const { updateTenantMobileAppAssociation } =
      await import("./tenant-mobile-app-association");

    const result = await updateTenantMobileAppAssociation(
      {
        association: {
          ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
        },
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toMatchObject({ ok: true });
    expect(mockUpdateTenantMobileAppAssociationApi).toHaveBeenCalledWith(
      {
        association: {
          android: undefined,
          ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
        },
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "association.android.application_id",
      "Enter the application ID as two or more dot-separated parts, such as com.example.reader. Each part starts with a letter and holds only letters, digits, and underscores.",
    ],
    [
      "association.android.sha256_cert_fingerprints",
      "Enter from 1 to 10 SHA-256 certificate fingerprints, one per line.",
    ],
    [
      "association.android.sha256_cert_fingerprints[1]",
      `The certificate fingerprint was refused: ${FINGERPRINT_B}. Enter each fingerprint once, as 32 colon-separated hex bytes.`,
    ],
    [
      "association.ios.team_id",
      "Enter the Team ID as ten letters and digits, such as ABCDE12345.",
    ],
    [
      "association.ios.bundle_identifier",
      "Enter the bundle identifier as two or more dot-separated parts of letters, digits, and hyphens, such as com.example.reader.",
    ],
  ])("names the field the API refused (%s)", async (field, message) => {
    mockUpdateTenantMobileAppAssociationApi.mockRejectedValueOnce(
      fieldViolation(field)
    );

    const { updateTenantMobileAppAssociation } =
      await import("./tenant-mobile-app-association");

    const result = await updateTenantMobileAppAssociation(
      {
        association: {
          android: {
            applicationId: "com.example.reader",
            sha256CertFingerprints: [FINGERPRINT_A, FINGERPRINT_B],
          },
          ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
        },
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({ message, ok: false });
  });

  it.each([
    {
      count: "1",
      message:
        "1 subscription sold through the App Store is still billed, and its renewals, cancellations, and refunds are read for this iOS app, so the app cannot be removed and its bundle identifier cannot be changed until that subscription has ended. Turn off Use the App Store under Payment methods to stop selling through it.",
      reason: "APP_STORE_SUBSCRIPTIONS_OUTSTANDING",
    },
    {
      count: "3",
      message:
        "3 subscriptions sold through Google Play are still billed, and their renewals, cancellations, and refunds are read for this Android app, so the app cannot be removed and its application ID cannot be changed until those subscriptions have ended. Turn off Use Google Play under Payment methods to stop selling through it.",
      reason: "GOOGLE_PLAY_SUBSCRIPTIONS_OUTSTANDING",
    },
  ])(
    "says which store keeps its app and how many subscriptions it bills ($reason)",
    async ({ count, message, reason }) => {
      mockUpdateTenantMobileAppAssociationApi.mockRejectedValueOnce(
        new ConnectError(
          "the store goes on billing subscriptions",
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

      const { updateTenantMobileAppAssociation } =
        await import("./tenant-mobile-app-association");

      const result = await updateTenantMobileAppAssociation(
        { association: {}, tenantId: "TENANT001" },
        "en"
      );

      expect(result).toEqual({ message, ok: false });
    }
  );

  it("tells an operator who is not a tenant admin that the save was refused", async () => {
    mockUpdateTenantMobileAppAssociationApi.mockRejectedValueOnce(
      new ConnectError("tenant admin required", Code.PermissionDenied)
    );

    const { updateTenantMobileAppAssociation } =
      await import("./tenant-mobile-app-association");

    const result = await updateTenantMobileAppAssociation(
      { association: {}, tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });

  it("refuses a save without a session before calling the API", async () => {
    mockGetAccessToken.mockResolvedValueOnce("");

    const { updateTenantMobileAppAssociation } =
      await import("./tenant-mobile-app-association");

    const result = await updateTenantMobileAppAssociation(
      { association: {}, tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
    expect(mockUpdateTenantMobileAppAssociationApi).not.toHaveBeenCalled();
  });
});
