// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderServerComponent } from "#lib/render-server-component";
import { listPlatformEndUsers } from "#lib/users";
import type { PlatformEndUserSummary } from "#lib/users";

import UsersPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("#lib/users", () => ({
  listPlatformEndUsers: vi.fn(),
  searchPlatformTenantFilterOptions: vi.fn(),
}));

vi.mock("#lib/tenants", () => ({
  getPlatformTenant: vi.fn(),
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

const READER = {
  createdAt: "2026-01-02T03:04:05Z",
  email: "riley.morgan@example.com",
  id: "22222222-2222-4222-8222-222222222222",
  name: "Riley Morgan",
  publicId: "user_0000001",
  status: "active",
  tenantMember: false,
  tenantName: "Northwind Comics",
  tenantPublicId: "tenant_00001",
} satisfies PlatformEndUserSummary;

const renderPage = (searchParams: Record<string, string> = {}) =>
  renderServerComponent(
    <UsersPage
      params={Promise.resolve({ locale: "en" })}
      searchParams={Promise.resolve(searchParams)}
    />
  );

afterEach(() => {
  cleanup();
});

describe("UsersPage", () => {
  it("names every filter, telling the two ends of the period apart", async () => {
    vi.mocked(listPlatformEndUsers).mockResolvedValue({
      nextToken: "",
      ok: true,
      previousToken: "",
      users: [],
    });

    // The tenant select is drawn once the address names a tenant.
    await renderPage({ tenant_id: "44444444-4444-4444-8444-444444444444" });

    expect(
      screen.getByRole("textbox", { name: "Email address" })
    ).toBeDefined();
    expect(
      screen.getByRole("searchbox", { name: "Search tenants" })
    ).toBeDefined();
    expect(screen.getByLabelText("Registered from")).toBeDefined();
    expect(screen.getByLabelText("Registered to")).toBeDefined();

    for (const name of ["Status", "Tenant", "Users per page"]) {
      expect(screen.getByRole("combobox", { name })).toBeDefined();
    }
  });

  it("shows the list and its pager once the read succeeds", async () => {
    vi.mocked(listPlatformEndUsers).mockResolvedValue({
      nextToken: "",
      ok: true,
      previousToken: "",
      users: [READER],
    });

    await renderPage();

    expect(screen.getByRole("table")).toBeDefined();
    expect(
      screen.getByRole("navigation", { name: "User list pagination" })
    ).toBeDefined();
    expect(screen.getByText("Showing 1")).toBeDefined();
    expect(screen.queryByText("Could not display users")).toBeNull();
  });

  it("replaces the list with its error when the read fails, keeping the filters", async () => {
    vi.mocked(listPlatformEndUsers).mockResolvedValue({
      message: "The service is unavailable.",
      nextToken: "",
      ok: false,
      previousToken: "",
      users: [],
    });

    await renderPage();

    expect(screen.getByText("Could not display users")).toBeDefined();
    expect(screen.getByText("The service is unavailable.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Filter" })).toBeDefined();
    expect(
      screen.getByRole("searchbox", { name: "Search tenants" })
    ).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    // Neither a count nor the "-" that stands in for one.
    expect(screen.queryByText(/^(?:-|Showing .*)$/u)).toBeNull();
  });
});
