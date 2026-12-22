// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { TenantBrandLogo } from "./tenant-brand-logo";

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

describe("TenantBrandLogo", () => {
  it("shows the logo image", () => {
    render(<TenantBrandLogo alt="Acme Publishing logo" variant={variant} />);

    expect(
      screen
        .getByAltText<HTMLImageElement>("Acme Publishing logo")
        .src.includes("logo-1")
    ).toBe(true);
  });

  it("renders nothing when the image fails to load", () => {
    render(<TenantBrandLogo alt="Acme Publishing logo" variant={variant} />);

    fireEvent.error(screen.getByAltText("Acme Publishing logo"));

    expect(screen.queryByAltText("Acme Publishing logo")).toBeNull();
  });

  it("shows its children in place of an image that fails to load", () => {
    render(
      <TenantBrandLogo alt="Acme Publishing logo" variant={variant}>
        <p>Acme Publishing</p>
      </TenantBrandLogo>
    );

    expect(screen.queryByText("Acme Publishing")).toBeNull();

    fireEvent.error(screen.getByAltText("Acme Publishing logo"));

    expect(screen.queryByAltText("Acme Publishing logo")).toBeNull();
    expect(screen.getByText("Acme Publishing")).toBeDefined();
  });

  it("tries a logo whose URL changed after the previous one failed", () => {
    const { rerender } = render(
      <TenantBrandLogo alt="Acme Publishing logo" variant={variant}>
        <p>Acme Publishing</p>
      </TenantBrandLogo>
    );

    fireEvent.error(screen.getByAltText("Acme Publishing logo"));

    rerender(
      <TenantBrandLogo
        alt="Acme Publishing logo"
        variant={{ ...variant, url: "/images/tenants/logo-2" }}
      >
        <p>Acme Publishing</p>
      </TenantBrandLogo>
    );

    expect(
      screen
        .getByAltText<HTMLImageElement>("Acme Publishing logo")
        .src.includes("logo-2")
    ).toBe(true);
    expect(screen.queryByText("Acme Publishing")).toBeNull();
  });
});
