// @vitest-environment jsdom

import { sharedCatalog } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminBrandLogo } from "./admin-brand-logo";

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
  loadAdminMessages: () => Promise.resolve(sharedCatalog("en")),
}));

vi.mock("./tenant-brand-logo", () => ({
  TenantBrandLogo: ({
    alt,
    children,
    variant,
  }: {
    alt: string;
    children?: ReactNode;
    variant: { url: string };
  }) => (
    <>
      {/* oxlint-disable-next-line next/no-img-element -- next/image needs a loader */}
      <img alt={alt} src={variant.url} />
      <div data-testid="logo-fallback">{children}</div>
    </>
  ),
}));

const variant = {
  contentType: "image/png",
  fileSizeBytes: 1024n,
  height: 64,
  label: "original",
  url: "/images/tenants/logo-1",
  variantType: "logo",
  width: 128,
};

afterEach(() => {
  cleanup();
});

describe("AdminBrandLogo", () => {
  it("builds the alternative text from the catalog", async () => {
    render(await AdminBrandLogo({ tenantName: "Acme Publishing", variant }));

    expect(screen.getByAltText("Acme Publishing logo")).toBeDefined();
  });

  it("hands its children to the logo as what stands in for its image", async () => {
    render(
      await AdminBrandLogo({
        children: <p>Acme Publishing</p>,
        tenantName: "Acme Publishing",
        variant,
      })
    );

    expect(screen.getByTestId("logo-fallback").textContent).toBe(
      "Acme Publishing"
    );
  });
});
