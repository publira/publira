import { Code, ConnectError } from "@publira/api-client/errors";
import {
  AgeVerification,
  AppPurchaseRoute,
  CommentMode,
  TenantBrandMarkKind,
} from "@publira/api-client/public/types";
import { DEFAULT_TENANT_THEME_COLORS } from "@publira/utils/theme-css-variables";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  consentPages,
  getTenantAgeVerification,
  getTenantCommentMode,
  getTenantDefaultLocale,
  getTenantDisplayTimeZone,
  getTenantLegalPages,
  getTenantLinkDefaultLocale,
  getTenantLinkSupportedLocales,
  getTenantPublicOrigin,
  getTenantSignInClients,
  getTenantCreatorPagesEnabled,
  getTenantSignUp,
  getTenantSiteCopy,
  getTenantSiteInfo,
  getTenantSupportedLocales,
  getTenantTheme,
  getTenantWebPushPublicKey,
  readConsentPageVersionIds,
  tenantSales,
} from "./tenant";
import { tenantSiteCacheTag } from "./tenant-resolution";

const { mockCacheLife, mockCacheTag, mockGetTenant, mockGetTenantLegalPages } =
  vi.hoisted(() => ({
    mockCacheLife: vi.fn(),
    mockCacheTag: vi.fn(),
    mockGetTenant: vi.fn(),
    mockGetTenantLegalPages: vi.fn(),
  }));

// The reads run without the Next.js cache runtime here, so the `"use cache"`
// helpers are stubbed rather than exercised.
vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    tenant: {
      getTenant: mockGetTenant,
      getTenantLegalPages: mockGetTenantLegalPages,
    },
  },
  buildClientAddressHeaders: () =>
    Promise.resolve({ headers: { "X-Forwarded-For": "203.0.113.7" } }),
}));

const DROPPED_ENTRY = { expire: 0, revalidate: 0, stale: 0 };

const tenantResponse = {
  acceptsPayments: true,
  copyrightText: "© Example",
  currency: "USD",
  defaultLocale: "en",
  signUpClosedMessage: "",
  signUpOpen: true,
  siteDescription: "",
  siteTagline: "",
  supportedLocales: ["ja", "en"],
  tenantDomain: "example.test",
  tenantName: "Example Tenant",
  tenantPublicId: "TENANT_PUBLIC",
  theme: undefined,
  timezone: "America/Los_Angeles",
};

const brandingVariant = (url: string) => ({
  url,
  contentType: "image/png",
  fileSizeBytes: 1024n,
  height: 64,
  label: "original",
  variantType: "icon",
  width: 64,
});

describe("tenant", () => {
  beforeEach(() => {
    mockCacheLife.mockReset();
    mockCacheTag.mockReset();
    mockGetTenant.mockReset();
    mockGetTenantLegalPages.mockReset();
  });

  it("tags the theme read so theme.css can be dropped on its own", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      theme: { primaryColor: "#112233" },
    });

    await expect(getTenantTheme(" TENANT_001 ")).resolves.toMatchObject({
      dark: undefined,
      light: { primaryColor: "#112233" },
    });

    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT_001:theme");
    expect(mockGetTenant).toHaveBeenCalledWith({
      tenant: { tenantId: "TENANT_001" },
    });
  });

  it("reads the dark palette beside the light one", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      darkTheme: { ...DEFAULT_TENANT_THEME_COLORS, backgroundColor: "#1A1917" },
      theme: { primaryColor: "#112233" },
    });

    await expect(getTenantTheme("TENANT_001")).resolves.toMatchObject({
      dark: { backgroundColor: "#1a1917" },
      light: { primaryColor: "#112233" },
    });
  });

  it("offers no dark theme for a dark palette missing a color", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      darkTheme: { ...DEFAULT_TENANT_THEME_COLORS, mutedColor: "" },
    });

    await expect(getTenantTheme("TENANT_001")).resolves.toMatchObject({
      dark: undefined,
    });
  });

  it("carries the tenant's time zone and whether it takes payments, under the site tag", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    const info = await getTenantSiteInfo("TENANT_001");

    expect(mockGetTenant).toHaveBeenCalledWith({
      tenant: { tenantId: "TENANT_001" },
    });
    expect(info?.timeZone).toBe("America/Los_Angeles");
    expect(info?.acceptsPayments).toBe(true);
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      tenantSiteCacheTag("TENANT_001")
    );
  });

  it("carries the currency the tenant sells in", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.currency).toBe("USD");
  });

  it("reads no tenant from a response that names no currency", async () => {
    mockGetTenant.mockResolvedValueOnce({ ...tenantResponse, currency: "" });

    expect(await getTenantSiteInfo("TENANT_001")).toBeNull();
  });

  it("carries the tax rate and the invoice details the tenant states", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      invoice: {
        legalName: " Example Publishing ",
        registrationNumber: "T1234567890123",
        taxRateBps: 1000,
      },
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.invoice).toEqual({
      legalName: "Example Publishing",
      registrationNumber: "T1234567890123",
      taxRateBps: 1000,
    });
    expect(tenantSales(info).taxIncluded).toBe(true);
  });

  it("says no price includes tax where the tenant states no rate", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      invoice: { legalName: "", registrationNumber: "" },
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.invoice).toEqual({
      legalName: undefined,
      registrationNumber: undefined,
      taxRateBps: null,
    });
    expect(tenantSales(info).taxIncluded).toBe(false);
  });

  it("carries that a tenant takes no payments", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      acceptsPayments: false,
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.acceptsPayments).toBe(false);
  });

  it("carries where the app sells through the stores without a web payment provider", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      acceptsAppStorePayments: false,
      acceptsGooglePlayPayments: true,
      acceptsPayments: false,
      appPurchaseRoute: AppPurchaseRoute.STORE,
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.appPayments).toEqual({ appStore: false, googlePlay: true });
  });

  it("carries the store listings of the tenant's app", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      appStoreUrl: " https://apps.apple.com/app/id123 ",
      googlePlayUrl: "https://play.google.com/store/apps/details?id=test",
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.appStoreUrl).toBe("https://apps.apple.com/app/id123");
    expect(info?.googlePlayUrl).toBe(
      "https://play.google.com/store/apps/details?id=test"
    );
  });

  it("offers a sign-in provider only where the site has a client to sign in through", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      appleSignIn: { servicesId: "" },
      googleSignIn: { iosClientId: "ios-client", webClientId: " web-client " },
      microsoftSignIn: { clientId: " microsoft-client " },
    });

    await expect(getTenantSignInClients("TENANT_001")).resolves.toEqual({
      google: "web-client",
      microsoft: "microsoft-client",
    });
  });

  it("offers no sign-in provider where the tenant enabled none", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    await expect(getTenantSignInClients("TENANT_001")).resolves.toEqual({});
  });

  it("carries the pages the tenant names as its terms and privacy policy in the reader's locale", async () => {
    mockGetTenantLegalPages.mockResolvedValueOnce({
      privacyPage: {
        slug: "/privacy",
        title: "Privacy policy",
        versionId: "privacy-v2",
      },
      termsPage: {
        slug: "/legal/terms",
        title: " Terms of service ",
        versionId: "terms-v1",
      },
    });

    await expect(getTenantLegalPages("TENANT_001", "ja")).resolves.toEqual({
      privacyPage: {
        href: "/privacy",
        title: "Privacy policy",
        versionId: "privacy-v2",
      },
      termsPage: {
        href: "/legal/terms",
        title: "Terms of service",
        versionId: "terms-v1",
      },
    });
    expect(mockGetTenantLegalPages).toHaveBeenCalledWith({
      locale: "ja",
      tenant: { tenantId: "TENANT_001" },
    });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      tenantSiteCacheTag("TENANT_001")
    );
  });

  it("treats a role the tenant names no page for as absent", async () => {
    mockGetTenantLegalPages.mockResolvedValueOnce({
      termsPage: { slug: "/terms", title: "Terms", versionId: "" },
    });

    await expect(getTenantLegalPages("TENANT_001", "en")).resolves.toEqual({
      privacyPage: undefined,
      termsPage: undefined,
    });
  });

  it("names no page to agree to while the pages cannot be read", async () => {
    mockGetTenantLegalPages.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(getTenantLegalPages("TENANT_001", "en")).resolves.toEqual({});
  });

  it("asks consent to a page named for both roles once", () => {
    const page = { href: "/legal", title: "Legal", versionId: "legal-v1" };

    expect(consentPages({ privacyPage: page, termsPage: page })).toEqual([
      page,
    ]);
  });

  it("reads the versions a sign-up asks consent to past the cache", async () => {
    mockGetTenantLegalPages.mockResolvedValueOnce({
      privacyPage: { slug: "/privacy", title: "Privacy", versionId: "p-v2" },
      termsPage: { slug: "/terms", title: "Terms", versionId: "t-v1" },
    });

    await expect(
      readConsentPageVersionIds("TENANT_001", "ja")
    ).resolves.toEqual(["t-v1", "p-v2"]);
    expect(mockGetTenantLegalPages).toHaveBeenCalledWith(
      { locale: "ja", tenant: { tenantId: "TENANT_001" } },
      { headers: { "X-Forwarded-For": "203.0.113.7" } }
    );
    expect(mockCacheTag).not.toHaveBeenCalled();
  });

  it("reports unreadable versions instead of asking consent to none", async () => {
    mockGetTenantLegalPages.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(
      readConsentPageVersionIds("TENANT_001", "ja")
    ).rejects.toMatchObject({ code: Code.Unavailable });
  });

  it("treats a store the app is not listed in as absent", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      appStoreUrl: "",
      googlePlayUrl: "",
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.appStoreUrl).toBeUndefined();
    expect(info?.googlePlayUrl).toBeUndefined();
  });

  it("carries the VAPID public key a browser subscribes to Web Push with", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      webPushVapidPublicKey: "BPublicKey",
    });

    await expect(getTenantWebPushPublicKey("TENANT_001")).resolves.toBe(
      "BPublicKey"
    );
  });

  it("treats a deployment with no Web Push credentials as having no key", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      webPushVapidPublicKey: "",
    });

    await expect(getTenantWebPushPublicKey("TENANT_001")).resolves.toBeNull();
  });

  it("writes the tenant's public origin from its stored domain", async () => {
    vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "");
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    await expect(getTenantPublicOrigin("TENANT_001")).resolves.toBe(
      "https://example.test"
    );
  });

  it("writes the public origin on the deployment's scheme and the saved port", async () => {
    vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "http");
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      tenantDomain: " https://example.test:3180/ ",
    });

    await expect(getTenantPublicOrigin("TENANT_001")).resolves.toBe(
      "http://example.test:3180"
    );
  });

  it("refuses a scheme the origin cannot be built on", async () => {
    vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "ftp");
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    await expect(getTenantPublicOrigin("TENANT_001")).rejects.toThrow(
      "PUBLIRA_TENANT_URL_SCHEME"
    );
  });

  it("treats a tenant with no stored domain as having no origin", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      tenantDomain: "   ",
    });

    await expect(getTenantPublicOrigin("TENANT_001")).resolves.toBeNull();
  });

  it("takes new readers where the tenant has not closed sign-up", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    await expect(getTenantSignUp("TENANT_001")).resolves.toEqual({
      open: true,
    });
  });

  it("carries the tenant's notice while sign-up is closed", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      signUpClosedMessage: " Back in spring. ",
      signUpOpen: false,
    });

    await expect(getTenantSignUp("TENANT_001")).resolves.toEqual({
      message: "Back in spring.",
      open: false,
    });
  });

  it("leaves the notice to the site while the tenant wrote none", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      signUpOpen: false,
    });

    await expect(getTenantSignUp("TENANT_001")).resolves.toEqual({
      open: false,
    });
  });

  it("keeps the sign-up form while the tenant cannot be read", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(getTenantSignUp("TENANT_001")).resolves.toEqual({
      open: true,
    });
  });

  it("shows the Author pages where the tenant turned them on", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      creatorPagesEnabled: true,
    });

    await expect(getTenantCreatorPagesEnabled("TENANT_001")).resolves.toBe(
      true
    );
  });

  it("hides the way to the Author pages while the tenant cannot be read", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(getTenantCreatorPagesEnabled("TENANT_001")).resolves.toBe(
      false
    );
  });

  it("carries the ratings the tenant makes a reader prove an age for", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      ageVerification: AgeVerification.R15_AND_R18,
    });

    await expect(getTenantAgeVerification("TENANT_001")).resolves.toBe(
      "r15_and_r18"
    );
  });

  it("treats a tenant that has chosen no age rule as asking for nothing", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      ageVerification: AgeVerification.UNSPECIFIED,
    });

    await expect(getTenantAgeVerification("TENANT_001")).resolves.toBe("none");
  });

  it("asks for no age while the tenant cannot be read", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(getTenantAgeVerification("TENANT_001")).resolves.toBe("none");
  });

  it.each([
    { commentMode: CommentMode.IMMEDIATE, expected: "immediate" },
    {
      commentMode: CommentMode.APPROVAL_REQUIRED,
      expected: "approval_required",
    },
  ])(
    "publishes comments the way the tenant chose: $expected",
    async ({ commentMode, expected }) => {
      mockGetTenant.mockResolvedValueOnce({ ...tenantResponse, commentMode });

      await expect(getTenantCommentMode("TENANT_001")).resolves.toBe(expected);
    }
  );

  it("offers no comments while the tenant cannot be read", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(getTenantCommentMode("TENANT_001")).resolves.toBe("disabled");
  });

  it("carries the icon the tenant uploaded and when it changed", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      theme: {
        iconImageUpdatedAt: "2026-08-19T00:00:00.000Z",
        iconImageVariants: [brandingVariant("/images/tenants/icon-1")],
      },
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.iconImageUpdatedAt).toBe("2026-08-19T00:00:00.000Z");
    expect(info?.iconImageVariants).toEqual([
      brandingVariant("/images/tenants/icon-1"),
    ]);
  });

  it("carries no icon while the tenant has uploaded none", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.iconImageVariants).toBeUndefined();
  });

  it("carries the logo the tenant uploaded", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      theme: {
        logoImageUpdatedAt: "2026-08-19T00:00:00.000Z",
        logoImageVariants: [brandingVariant("/images/tenants/logo-1")],
      },
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.logoImageVariants).toEqual([
      brandingVariant("/images/tenants/logo-1"),
    ]);
  });

  it("carries no logo while the tenant has uploaded none", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.logoImageVariants).toBeUndefined();
  });

  it("carries the image the tenant uploaded for the sign-in panel", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      theme: {
        signInImageUpdatedAt: "2026-10-24T00:00:00.000Z",
        signInImageVariants: [brandingVariant("/images/tenants/sign-in-1")],
      },
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.signInImageVariants).toEqual([
      brandingVariant("/images/tenants/sign-in-1"),
    ]);
  });

  it("carries no sign-in image while the tenant has uploaded none", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.signInImageVariants).toBeUndefined();
  });

  it("carries the brand marks the tenant uploaded by kind", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      brandMarks: [
        {
          imageVariants: [brandingVariant("/images/tenants/media-1/x_share")],
          kind: TenantBrandMarkKind.X_SHARE,
        },
        {
          imageVariants: [
            brandingVariant("/images/tenants/media-2/app_store_badge"),
          ],
          kind: TenantBrandMarkKind.APP_STORE_BADGE,
        },
      ],
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.brandMarks).toEqual({
      app_store_badge: [
        brandingVariant("/images/tenants/media-2/app_store_badge"),
      ],
      x_share: [brandingVariant("/images/tenants/media-1/x_share")],
    });
  });

  it("drops a brand mark of a kind this build has no name for", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      brandMarks: [
        {
          imageVariants: [brandingVariant("/images/tenants/media-1/unknown")],
          kind: TenantBrandMarkKind.UNSPECIFIED,
        },
      ],
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.brandMarks).toBeUndefined();
  });

  it("carries no brand marks while the tenant has uploaded none", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.brandMarks).toBeUndefined();
  });

  it("falls back to UTC when the tenant's time zone is blank", async () => {
    mockGetTenant.mockResolvedValueOnce({ ...tenantResponse, timezone: "  " });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.timeZone).toBe("UTC");
  });

  it("displays times in the tenant's time zone", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    await expect(getTenantDisplayTimeZone("TENANT_001")).resolves.toBe(
      "America/Los_Angeles"
    );
  });

  it("displays times in UTC while the tenant cannot be read", async () => {
    // Degrading to the host's zone would make the rendered wall clock depend on
    // where the container runs, which is exactly what the tenant zone removes.
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(getTenantDisplayTimeZone("TENANT_001")).resolves.toBe("UTC");
  });

  it("displays times in UTC for an empty tenant ID without calling the API", async () => {
    await expect(getTenantDisplayTimeZone("  ")).resolves.toBe("UTC");
    expect(mockGetTenant).not.toHaveBeenCalled();
  });

  it("carries the tenant's default locale", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.defaultLocale).toBe("en");
  });

  it("refuses a locale this build serves no catalog for", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      defaultLocale: "fr",
    });

    // The chrome degrades the way any unreadable tenant does; the callers that
    // need a language to render in are the ones that hear about it.
    await expect(getTenantSiteInfo("TENANT_001")).resolves.toBeNull();
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED_ENTRY);
  });

  it("answers the tenant's own default locale", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    await expect(getTenantDefaultLocale("TENANT_001")).resolves.toBe("en");
  });

  it("reports an unreadable tenant instead of naming a locale", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(getTenantDefaultLocale("TENANT_001")).rejects.toThrow(
      "tenant default locale is unavailable"
    );
  });

  it("answers the tenant's own default for a link to be built against", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    await expect(getTenantLinkDefaultLocale("TENANT_001")).resolves.toBe("en");
  });

  it("builds links against no default while the tenant cannot be read", async () => {
    // The site chrome builds its links from this on every page, so a throw
    // here would replace the whole site with an error screen during an outage.
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(getTenantLinkDefaultLocale("TENANT_001")).resolves.toBeNull();
  });

  it("lists the locales the site offers in registry order, its default among them", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      defaultLocale: "ko",
      supportedLocales: ["en", "ja"],
    });

    const info = await getTenantSiteInfo("TENANT_001");

    expect(info?.supportedLocales).toStrictEqual(["ja", "en", "ko"]);
  });

  it("refuses an offered locale this build serves no catalog for", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      supportedLocales: ["en", "fr"],
    });

    await expect(getTenantSiteInfo("TENANT_001")).resolves.toBeNull();
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED_ENTRY);
  });

  it("answers the locales the tenant offers", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    await expect(
      getTenantSupportedLocales("TENANT_001")
    ).resolves.toStrictEqual(["ja", "en"]);
  });

  it("reports an unreadable tenant instead of listing locales", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(getTenantSupportedLocales("TENANT_001")).rejects.toThrow(
      "tenant supported locales are unavailable"
    );
  });

  it("lists no locales for the switcher while the tenant cannot be read", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(
      getTenantLinkSupportedLocales("TENANT_001")
    ).resolves.toBeNull();
  });

  it("reads the site copy in the reader's locale", async () => {
    mockGetTenant.mockResolvedValueOnce({
      ...tenantResponse,
      copyrightText: " © Example ",
      siteDescription: "Comics from Example.",
      siteTagline: "Read every week",
    });

    await expect(getTenantSiteCopy(" TENANT_001 ", "en")).resolves.toEqual({
      copyrightText: "© Example",
      siteDescription: "Comics from Example.",
      siteTagline: "Read every week",
    });
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT_001:site");
    expect(mockGetTenant).toHaveBeenCalledWith({
      locale: "en",
      tenant: { tenantId: "TENANT_001" },
    });
  });

  it("leaves out site copy the tenant has not written", async () => {
    mockGetTenant.mockResolvedValueOnce(tenantResponse);

    await expect(getTenantSiteCopy("TENANT_001", "ja")).resolves.toEqual({
      copyrightText: "© Example",
      siteDescription: undefined,
      siteTagline: undefined,
    });
  });

  it("reads no site copy while the tenant cannot be obtained", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    await expect(getTenantSiteCopy("TENANT_001", "en")).resolves.toEqual({});
  });

  describe.each([
    {
      name: "getTenantSiteInfo",
      read: () => getTenantSiteInfo("TENANT_001"),
      unavailable: null,
    },
    {
      name: "getTenantSiteCopy",
      read: () => getTenantSiteCopy("TENANT_001", "en"),
      unavailable: {},
    },
    {
      name: "getTenantTheme",
      read: () => getTenantTheme("TENANT_001"),
      unavailable: null,
    },
    {
      name: "getTenantLegalPages",
      read: () => getTenantLegalPages("TENANT_001", "en"),
      unavailable: {},
    },
  ])("the cache entry of $name", ({ read, unavailable }) => {
    it("is kept when the API answers", async () => {
      mockGetTenant.mockResolvedValueOnce(tenantResponse);
      mockGetTenantLegalPages.mockResolvedValueOnce({});

      await read();

      expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 30 });
    });

    it("is dropped when the API cannot be asked", async () => {
      const failure = new ConnectError("upstream is down", Code.Unavailable);
      mockGetTenant.mockRejectedValueOnce(failure);
      mockGetTenantLegalPages.mockRejectedValueOnce(failure);

      await expect(read()).resolves.toEqual(unavailable);
      expect(mockCacheLife).toHaveBeenCalledWith(DROPPED_ENTRY);
    });
  });
});
