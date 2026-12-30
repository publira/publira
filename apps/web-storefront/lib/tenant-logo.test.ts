import { describe, expect, it } from "vitest";

import type { TenantImageVariant, TenantSiteInfo } from "./tenant";
import { resolveTenantLogoVariant } from "./tenant-logo";

const siteInfo = (overrides: Partial<TenantSiteInfo>): TenantSiteInfo => ({
  acceptsPayments: false,
  acceptsPromotionCodes: false,
  ageVerification: "none",
  appPayments: { appStore: false, googlePlay: false },
  commentMode: "disabled",
  creatorPagesEnabled: false,
  currency: "JPY",
  defaultLocale: "ja",
  domain: "example.test",
  invoice: { taxRateBps: null },
  name: "Example Tenant",
  paymentProviders: [],
  publicId: "TENANT_PUBLIC",
  signUpOpen: true,
  supportedLocales: ["ja"],
  timeZone: "UTC",
  ...overrides,
});

const logoVariant = (
  overrides: Partial<TenantImageVariant> = {}
): TenantImageVariant => ({
  contentType: "image/png",
  fileSizeBytes: 1024n,
  height: 64,
  label: "original",
  url: "/images/tenants/logo-1",
  variantType: "logo",
  width: 128,
  ...overrides,
});

describe("resolveTenantLogoVariant", () => {
  it("answers the first variant of the logo the tenant uploaded", () => {
    const variant = logoVariant();

    expect(
      resolveTenantLogoVariant(siteInfo({ logoImageVariants: [variant] }))
    ).toEqual(variant);
  });

  it("answers null for a tenant without a logo", () => {
    expect(resolveTenantLogoVariant(siteInfo({}))).toBeNull();
    expect(resolveTenantLogoVariant(null)).toBeNull();
  });

  it("reads a logo URL of blank space alone as no logo", () => {
    expect(
      resolveTenantLogoVariant(
        siteInfo({ logoImageVariants: [logoVariant({ url: "  " })] })
      )
    ).toBeNull();
  });

  it("reads a variant with no width or no height as no logo", () => {
    expect(
      resolveTenantLogoVariant(
        siteInfo({ logoImageVariants: [logoVariant({ width: 0 })] })
      )
    ).toBeNull();
    expect(
      resolveTenantLogoVariant(
        siteInfo({ logoImageVariants: [logoVariant({ height: 0 })] })
      )
    ).toBeNull();
  });
});
