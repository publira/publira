// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { verifyPlatformSession } from "#lib/auth-session";
import { renderServerComponent } from "#lib/render-server-component";
import { listPlatformTenants } from "#lib/tenants";
import type { PlatformTenantSummary } from "#lib/tenants";

import TenantsPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("#lib/auth-session", () => ({ verifyPlatformSession: vi.fn() }));

vi.mock("#lib/tenants", () => ({
  listPlatformTenants: vi.fn(),
}));

vi.mock("#lib/platform-settings", () => ({
  getPlatformDisplayTimeZone: () => Promise.resolve("UTC"),
}));

// The Help link reads the platform's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

// `next/form` reads the App Router's context, which no test here mounts.
vi.mock("next/form", () => ({
  default: ({ children }: React.PropsWithChildren) => <form>{children}</form>,
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const TENANT = {
  adminDomain: "admin.northwind.example.com",
  createdAt: "2026-01-02T03:04:05Z",
  domain: "northwind.example.com",
  imageDomain: "",
  name: "Northwind Comics",
  publicId: "tenant_00001",
  status: "active",
} satisfies PlatformTenantSummary;

const renderPage = () =>
  renderServerComponent(
    <TenantsPage
      params={Promise.resolve({ locale: "en" })}
      searchParams={Promise.resolve({})}
    />
  );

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

describe("TenantsPage", () => {
  it("names every filter", async () => {
    vi.mocked(listPlatformTenants).mockResolvedValue({
      nextToken: "",
      ok: true,
      previousToken: "",
      tenants: [],
    });

    await renderPage();

    expect(
      screen.getByRole("searchbox", { name: "Search tenants" })
    ).toBeDefined();
    expect(screen.getByRole("combobox", { name: "Status" })).toBeDefined();
  });

  it("shows the list and its pager once the read succeeds", async () => {
    vi.mocked(listPlatformTenants).mockResolvedValue({
      nextToken: "",
      ok: true,
      previousToken: "",
      tenants: [TENANT],
    });

    await renderPage();

    expect(screen.getByRole("table")).toBeDefined();
    expect(
      screen.getByRole("navigation", { name: "Tenant list pagination" })
    ).toBeDefined();
    expect(screen.queryByText("Could not display tenants")).toBeNull();
  });

  it.each([
    ["platform_auditor", 0],
    ["platform_operator", 1],
    ["platform_super_admin", 1],
  ])("shows a %s the Create tenant link %i times", async (role, count) => {
    signedInAs(role);
    vi.mocked(listPlatformTenants).mockResolvedValue({
      nextToken: "",
      ok: true,
      previousToken: "",
      tenants: [TENANT],
    });

    await renderPage();

    expect(
      screen.queryAllByRole("link", { name: "Create tenant" })
    ).toHaveLength(count);
  });

  it("replaces the list with its error when the read fails, keeping the filters", async () => {
    vi.mocked(listPlatformTenants).mockResolvedValue({
      message: "The service is unavailable.",
      nextToken: "",
      ok: false,
      previousToken: "",
      tenants: [],
    });

    await renderPage();

    expect(screen.getByText("Could not display tenants")).toBeDefined();
    expect(screen.getByText("The service is unavailable.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Filter" })).toBeDefined();
    expect(
      screen.getByRole("searchbox", { name: "Search tenants" })
    ).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});
