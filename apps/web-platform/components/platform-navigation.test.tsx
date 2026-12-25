// @vitest-environment jsdom

import { cleanup, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { verifyPlatformSession } from "#lib/auth-session";
import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import { PlatformNavigation } from "./platform-navigation";

const { mockUsePathname } = vi.hoisted(() => ({
  mockUsePathname: vi.fn(() => "/"),
}));

vi.mock("#lib/auth-session", () => ({ verifyPlatformSession: vi.fn() }));

vi.mock("./message", () => ({
  Message: ({ message }: { message: string }) => message,
}));

vi.mock("next/navigation", () => ({
  usePathname: mockUsePathname,
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const signedInAs = (role: string) => {
  vi.mocked(verifyPlatformSession).mockResolvedValue({
    name: "Avery Quinn",
    publicId: "operator_001",
    role,
  });
};

beforeEach(() => {
  signedInAs("platform_super_admin");
});

afterEach(() => {
  cleanup();
});

const currentHrefs = () =>
  screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.getAttribute("href"));

/** The hrefs of the items listed under the section with this title. */
const sectionHrefs = (title: string) => {
  const section = screen.getByText(title).parentElement;

  if (!section) {
    throw new Error(`No section is titled ${title}`);
  }

  return within(section)
    .getAllByRole("link")
    .map((link) => link.getAttribute("href"));
};

describe("PlatformNavigation", () => {
  it("groups the settings pages into the Platform, Services, and Policies sections", async () => {
    await renderResolvedServerComponent(PlatformNavigation());

    expect(sectionHrefs("platform.nav.platform")).toEqual(["/general"]);
    expect(sectionHrefs("platform.nav.services")).toEqual([
      "/services/email",
      "/services/storage",
      "/services/search",
      "/services/webpush",
      "/services/sign-in",
    ]);
    expect(sectionHrefs("platform.nav.policies")).toEqual([
      "/policies/security",
      "/policies/rate-limits",
      "/policies/community",
      "/policies/retention",
    ]);
    expect(sectionHrefs("platform.nav.governance")).toEqual([
      "/operators",
      "/users",
      "/audit-logs",
    ]);
  });

  it("links to no page under /settings", async () => {
    await renderResolvedServerComponent(PlatformNavigation());

    expect(
      screen
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"))
        .filter((href) => href?.startsWith("/settings"))
    ).toEqual([]);
  });

  it.each([
    "/general",
    "/services/email",
    "/services/storage",
    "/services/search",
    "/services/webpush",
    "/policies/security",
    "/policies/rate-limits",
    "/policies/community",
    "/policies/retention",
  ])("marks %s as the current page", async (pathname) => {
    mockUsePathname.mockReturnValue(pathname);

    await renderResolvedServerComponent(PlatformNavigation());

    expect(currentHrefs()).toEqual([pathname]);
  });

  it("marks no item on the signed-in operator's own account page", async () => {
    mockUsePathname.mockReturnValue("/account");

    await renderResolvedServerComponent(PlatformNavigation());

    expect(currentHrefs()).toEqual([]);
  });

  it.each([
    ["platform_auditor", ["/tenants"]],
    ["platform_operator", ["/tenants", "/tenants/new"]],
    ["platform_super_admin", ["/tenants", "/tenants/new"]],
  ])("lists for a %s the tenant pages it can use", async (role, hrefs) => {
    signedInAs(role);

    await renderResolvedServerComponent(PlatformNavigation());

    expect(sectionHrefs("platform.nav.tenants_section")).toEqual(hrefs);
  });
});
