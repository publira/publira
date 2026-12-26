import { readFile } from "node:fs/promises";

import { Code, ConnectError } from "@publira/api-client/errors";
import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTenantMobileAppAssociation,
  toAppleAppSiteAssociation,
  toAssetLinks,
} from "./mobile-app-association";

const { mockCacheLife, mockCacheTag, mockGetAssociation } = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAssociation: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    tenant: { getTenantMobileAppAssociation: mockGetAssociation },
  },
}));

vi.mock("./tenant", () => ({
  getTenantSiteInfo: vi.fn(),
}));

const FINGERPRINT_A = Array.from({ length: 32 }, () => "AB").join(":");
const FINGERPRINT_B = Array.from({ length: 32 }, () => "0C").join(":");

describe("getTenantMobileAppAssociation", () => {
  beforeEach(() => {
    mockCacheLife.mockReset();
    mockCacheTag.mockReset();
    mockGetAssociation.mockReset();
  });

  it("reads the tenant's apps under a tag of their own", async () => {
    mockGetAssociation.mockResolvedValueOnce({
      android: {
        applicationId: "com.example.reader",
        sha256CertFingerprints: [FINGERPRINT_A],
      },
      ios: undefined,
    });

    await expect(
      getTenantMobileAppAssociation(" TENANT_001 ")
    ).resolves.toStrictEqual({
      ok: true,
      value: {
        android: {
          applicationId: "com.example.reader",
          sha256CertFingerprints: [FINGERPRINT_A],
        },
        ios: undefined,
      },
    });
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT_001:mobile-app-association"
    );
    expect(mockGetAssociation).toHaveBeenCalledWith({
      tenant: { tenantId: "TENANT_001" },
    });
  });

  it("reads a tenant the API does not know as having no app", async () => {
    mockGetAssociation.mockRejectedValueOnce(
      new ConnectError("tenant not found", Code.NotFound)
    );

    await expect(
      getTenantMobileAppAssociation("TENANT_001")
    ).resolves.toStrictEqual({ ok: true, value: {} });
  });

  it("reports an unavailable API as a failure and keeps it out of the cache", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {
      /* expected outage log from getTenantMobileAppAssociation */
    });
    mockGetAssociation.mockRejectedValueOnce(
      new ConnectError("upstream", Code.Unavailable)
    );

    const result = await getTenantMobileAppAssociation("TENANT_001");

    expect(result.ok).toBe(false);
    expect(mockCacheLife).toHaveBeenLastCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("toAssetLinks", () => {
  it("names the app with every signing certificate, for its links and the site's passkeys", () => {
    expect(
      toAssetLinks({
        applicationId: "com.example.reader",
        sha256CertFingerprints: [FINGERPRINT_A, FINGERPRINT_B],
      })
    ).toStrictEqual([
      {
        relation: [
          "delegate_permission/common.handle_all_urls",
          "delegate_permission/common.get_login_creds",
        ],
        target: {
          namespace: "android_app",
          package_name: "com.example.reader",
          sha256_cert_fingerprints: [FINGERPRINT_A, FINGERPRINT_B],
        },
      },
    ]);
  });
});

/**
 * The paths the Android manifest claims as App Links, spelled as AASA
 * components.
 */
const manifestAppLinkPaths = async (): Promise<string[]> => {
  const manifest = await readFile(
    new URL(
      "../../../mobile/android/app/src/main/AndroidManifest.xml",
      import.meta.url
    ),
    "utf-8"
  );

  const filter =
    /<intent-filter android:autoVerify="true">(?<body>.*?)<\/intent-filter>/su.exec(
      manifest
    )?.groups?.body ?? "";

  return Array.from(
    filter.matchAll(/android:(?<attribute>path\w*)="(?<value>[^"]*)"/gu),
    ({ groups: { attribute, value } = {} }) => {
      if (attribute !== "path" && attribute !== "pathPrefix") {
        throw new Error(`No AASA spelling for android:${attribute}`);
      }

      return attribute === "pathPrefix" ? `${value}*` : `${value}`;
    }
  );
};

const documentFor = (supportedLocales: readonly Locale[]) =>
  toAppleAppSiteAssociation(
    {
      bundleIdentifier: "com.example.reader",
      teamId: "ABCDE12345",
    },
    supportedLocales
  );

const pathsFor = (supportedLocales: readonly Locale[]) =>
  documentFor(supportedLocales).applinks.details.flatMap((detail) =>
    detail.components.map((component) => component["/"])
  );

describe("toAppleAppSiteAssociation", () => {
  it("names the app as TEAM_ID.BUNDLE_IDENTIFIER", () => {
    const { details } = documentFor(["ja", "en"]).applinks;

    expect(details).toHaveLength(1);
    expect(details[0]?.appIDs).toStrictEqual(["ABCDE12345.com.example.reader"]);
  });

  it("lets the same app share the site's passkeys", () => {
    expect(documentFor(["ja", "en"]).webcredentials).toStrictEqual({
      apps: ["ABCDE12345.com.example.reader"],
    });
  });

  it("claims exactly the paths the Android manifest claims, bare and under every locale's prefix", async () => {
    const claimed = await manifestAppLinkPaths();

    expect(claimed).toContain("/series/*");
    expect(pathsFor(getLocales()).toSorted()).toStrictEqual(claimed.toSorted());
  });

  it("claims no path under the prefix of a locale the tenant does not offer", () => {
    const bare = pathsFor([]);

    expect(pathsFor(["ja", "en"])).toStrictEqual(
      ["", "/ja", "/en"].flatMap((prefix) =>
        bare.map((path) => `${prefix}${path}`)
      )
    );
  });
});
