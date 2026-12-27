// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { listPlatformAuditLogs } from "#lib/audit-logs";
import type { PlatformAuditLogSummary } from "#lib/audit-logs";
import { renderServerComponent } from "#lib/render-server-component";

import AuditLogsPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("#lib/audit-logs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/audit-logs")>()),
  listPlatformAuditLogs: vi.fn(),
}));

vi.mock("#lib/auth-session", () => ({
  redirectToLoginIfSessionRejected: () => Promise.resolve(),
}));

vi.mock("#lib/operators", () => ({
  listAllPlatformOperators: () => Promise.resolve({ ok: true, operators: [] }),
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

const ENTRY = {
  action: "tenant_created",
  actorName: "Avery Quinn",
  actorRole: "platform_super_admin",
  actorUserId: "11111111-1111-4111-8111-111111111111",
  actorUserPublicId: "operator_001",
  createdAt: "2026-01-02T03:04:05Z",
  outcome: "success",
  reason: "",
  targetId: "33333333-3333-4333-8333-333333333333",
  targetName: "Northwind Comics",
  targetPublicId: "tenant_00001",
  targetType: "tenant",
  tenantId: "33333333-3333-4333-8333-333333333333",
  tenantName: "Northwind Comics",
} satisfies PlatformAuditLogSummary;

const renderPage = () =>
  renderServerComponent(
    <AuditLogsPage
      params={Promise.resolve({ locale: "en" })}
      searchParams={Promise.resolve({})}
    />
  );

afterEach(() => {
  cleanup();
});

describe("AuditLogsPage", () => {
  it("names every filter", async () => {
    vi.mocked(listPlatformAuditLogs).mockResolvedValue({
      nextToken: "",
      ok: true,
      previousToken: "",
      auditLogs: [],
    });

    await renderPage();

    expect(screen.getByLabelText("From")).toBeDefined();
    expect(screen.getByLabelText("To")).toBeDefined();
    expect(screen.getByRole("combobox", { name: "Actor" })).toBeDefined();
    expect(screen.getByRole("combobox", { name: "Action" })).toBeDefined();
  });

  it("shows the list and its pager once the read succeeds", async () => {
    vi.mocked(listPlatformAuditLogs).mockResolvedValue({
      nextToken: "",
      ok: true,
      previousToken: "",
      auditLogs: [ENTRY],
    });

    await renderPage();

    expect(screen.getByRole("table")).toBeDefined();
    expect(
      screen.getByRole("navigation", { name: "Audit log pagination" })
    ).toBeDefined();
    expect(screen.getByText("Showing 1")).toBeDefined();
    expect(screen.queryByText("Could not display audit logs")).toBeNull();
  });

  it("replaces the list with its error when the read fails, keeping the filters", async () => {
    vi.mocked(listPlatformAuditLogs).mockResolvedValue({
      message: "The service is unavailable.",
      nextToken: "",
      ok: false,
      previousToken: "",
      requiresSignIn: false,
      auditLogs: [],
    });

    await renderPage();

    expect(screen.getByText("Could not display audit logs")).toBeDefined();
    expect(screen.getByText("The service is unavailable.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Filter" })).toBeDefined();
    expect(screen.getByLabelText("From")).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    // Neither a count nor the dash that stands in for one.
    expect(screen.queryByText(/^(?:—|Showing .*)$/u)).toBeNull();
  });
});
