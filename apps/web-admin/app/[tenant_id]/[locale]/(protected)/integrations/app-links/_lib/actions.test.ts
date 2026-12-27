import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockGetAccessToken,
  mockUpdateAssociation,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockUpdateAssociation: vi.fn(),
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

vi.mock("#lib/tenant-mobile-app-association", () => ({
  MAX_ANDROID_CERT_FINGERPRINTS: 10,
  tenantMobileAppAssociationCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:console-mobile-app-association`,
  updateTenantMobileAppAssociation: mockUpdateAssociation,
}));

vi.mock("#lib/store-payment-settings", () => ({
  tenantStorePaymentSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:store-payment-settings`,
}));

vi.mock("#lib/tenant-sign-in-settings", () => ({
  tenantSignInSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:sign-in-settings`,
}));

const FINGERPRINT_A = Array.from({ length: 32 }, () => "AA").join(":");
const FINGERPRINT_B = Array.from({ length: 32 }, () => "0b").join(":");

const formData = (fields: Record<string, string>): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

const android = {
  android_application_id: " com.example.reader ",
  android_enabled: "on",
  android_fingerprints: `${FINGERPRINT_A}\n\n  ${FINGERPRINT_B}  \n`,
};

const ios = {
  ios_bundle_identifier: "com.example.reader",
  ios_enabled: "on",
  ios_team_id: " abcde12345 ",
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("updateAppLinksAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockUpdateAssociation.mockResolvedValue({ association: {}, ok: true });
  });

  it("sends both platforms normalized and clears the settings read", async () => {
    const { updateAppLinksAction } = await import("./actions");

    const result = await updateAppLinksAction(
      null,
      formData({ ...android, ...ios })
    );

    expect(result).toEqual({ message: "The app links were saved.", ok: true });
    expect(mockUpdateAssociation).toHaveBeenCalledWith(
      {
        association: {
          android: {
            applicationId: "com.example.reader",
            sha256CertFingerprints: [
              FINGERPRINT_A,
              FINGERPRINT_B.toUpperCase(),
            ],
          },
          ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
        },
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-mobile-app-association`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:store-payment-settings`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:sign-in-settings`
    );
  });

  it("sends a write without a session to sign-in", async () => {
    await endSessionOnce(mockGetAccessToken);
    const { updateAppLinksAction } = await import("./actions");

    await expectSignInRedirect(
      updateAppLinksAction(null, formData({ ...android, ...ios }))
    );
    expect(mockUpdateAssociation).not.toHaveBeenCalled();
  });

  // A disabled field submits nothing, so an unticked platform arrives as no
  // fields at all.
  it("clears a platform whose box is unticked", async () => {
    const { updateAppLinksAction } = await import("./actions");

    await updateAppLinksAction(null, formData(ios));

    expect(mockUpdateAssociation).toHaveBeenCalledWith(
      {
        association: {
          android: undefined,
          ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
        },
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it.each([
    [
      "an application ID with one part",
      "android_application_id",
      { ...android, android_application_id: "reader" },
      "Enter the application ID as two or more dot-separated parts, such as com.example.reader. Each part starts with a letter and holds only letters, digits, and underscores.",
    ],
    [
      "no fingerprint",
      "android_fingerprints",
      { ...android, android_fingerprints: "\n" },
      "Enter from 1 to 10 SHA-256 certificate fingerprints, one per line.",
    ],
    [
      "a fingerprint that is not SHA-256",
      "android_fingerprints",
      { ...android, android_fingerprints: "AA:BB:CC" },
      "Not a SHA-256 certificate fingerprint: AA:BB:CC. Enter each as 32 colon-separated hex bytes (AA:BB:…).",
    ],
    [
      "a fingerprint listed twice",
      "android_fingerprints",
      {
        ...android,
        android_fingerprints: `${FINGERPRINT_A}\n${FINGERPRINT_A.toLowerCase()}`,
      },
      `A certificate fingerprint is listed twice: ${FINGERPRINT_A}`,
    ],
    [
      "a Team ID of the wrong length",
      "ios_team_id",
      { ...ios, ios_team_id: "ABCDE" },
      "Enter the Team ID as ten letters and digits, such as ABCDE12345.",
    ],
    [
      "a bundle identifier with one part",
      "ios_bundle_identifier",
      { ...ios, ios_bundle_identifier: "reader" },
      "Enter the bundle identifier as two or more dot-separated parts of letters, digits, and hyphens, such as com.example.reader.",
    ],
  ])("refuses %s before calling the API", async (_, field, fields, message) => {
    const { updateAppLinksAction } = await import("./actions");

    const result = await updateAppLinksAction(null, formData(fields));

    expect(result).toEqual({
      fieldErrors: { [field]: message },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateAssociation).not.toHaveBeenCalled();
  });

  it("returns the API's refusal and keeps the settings read", async () => {
    mockUpdateAssociation.mockResolvedValueOnce({
      message: "Could not save the app links. Please try again later.",
      ok: false,
    });
    const { updateAppLinksAction } = await import("./actions");

    const result = await updateAppLinksAction(null, formData(ios));

    expect(result).toEqual({
      message: "Could not save the app links. Please try again later.",
      ok: false,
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

  it("refuses updateAppLinksAction before anything is sent", async () => {
    const { updateAppLinksAction } = await import("./actions");

    await expect(
      updateAppLinksAction(null, formData({ ...android, ...ios }))
    ).rejects.toThrow("cross-origin request");

    expect(mockUpdateAssociation).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});
