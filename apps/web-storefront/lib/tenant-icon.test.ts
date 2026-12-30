import { describe, expect, it } from "vitest";

import type { TenantSiteInfo } from "./tenant";
import { resolveTenantIcons } from "./tenant-icon";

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

const iconVariant = (url: string) => ({
  url,
  contentType: "image/png",
  fileSizeBytes: 1024n,
  height: 64,
  label: "original",
  variantType: "icon",
  width: 64,
});

describe("resolveTenantIcons", () => {
  it("points to the icon the tenant uploaded", () => {
    const icons = resolveTenantIcons(
      siteInfo({
        iconImageVariants: [iconVariant("/images/tenants/icon-1")],
      })
    );

    expect(icons).toEqual({
      apple: [{ url: "/images/tenants/icon-1" }],
      icon: [{ url: "/images/tenants/icon-1" }],
    });
  });

  it("declares no icon for a tenant without one", () => {
    expect(resolveTenantIcons(siteInfo({}))).toBeUndefined();
    expect(resolveTenantIcons(null)).toBeUndefined();
  });

  it("reads an icon URL of blank space alone as no icon", () => {
    expect(
      resolveTenantIcons(siteInfo({ iconImageVariants: [iconVariant("  ")] }))
    ).toBeUndefined();
  });
});
