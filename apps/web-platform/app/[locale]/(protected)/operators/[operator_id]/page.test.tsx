// @vitest-environment jsdom

import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getPlatformOperator } from "#lib/operators";
import type { PlatformOperatorSummary } from "#lib/operators";
import { renderServerComponent } from "#lib/render-server-component";

import OperatorDetailPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("#lib/operators", () => ({
  getPlatformOperator: vi.fn(),
}));

vi.mock("#lib/platform-settings", () => ({
  getPlatformDisplayTimeZone: () => Promise.resolve("UTC"),
}));

// The page renders for the operator it shows, so none of the actions that
// another super admin would see is in the tree.
vi.mock("#lib/auth-session", () => ({
  verifyPlatformSession: () =>
    Promise.resolve({
      name: OPERATOR.name,
      publicId: OPERATOR.publicId,
      role: OPERATOR.role,
    }),
}));

// The Actions are `"use server"`, so the module they live in cannot be
// evaluated here at all.
vi.mock("./_lib/actions", () => ({
  deactivateOperatorAction: vi.fn(),
  suspendOperatorAction: vi.fn(),
  unsuspendOperatorAction: vi.fn(),
}));

vi.mock("./_components/operator-role-form", () => ({
  OperatorRoleForm: () => null,
}));

// The Help link reads the platform's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const OPERATOR = {
  createdAt: "2026-01-02T03:04:05Z",
  email: "avery.quinn@example.com",
  id: "11111111-1111-4111-8111-111111111111",
  name: "Avery Quinn",
  publicId: "operator_001",
  role: "platform_super_admin",
  status: "active",
} satisfies PlatformOperatorSummary;

const renderPage = () =>
  renderServerComponent(
    <OperatorDetailPage
      params={Promise.resolve({ operator_id: OPERATOR.publicId })}
    />
  );

const profileSection = (): HTMLElement => {
  const section = screen
    .getByRole("heading", { name: "Profile" })
    .closest("section");

  if (!section) {
    throw new Error("The Profile heading is not inside a section.");
  }

  return section;
};

afterEach(() => {
  cleanup();
});

describe("OperatorDetailPage", () => {
  beforeEach(() => {
    vi.mocked(getPlatformOperator).mockResolvedValue({
      ok: true,
      operator: OPERATOR,
    });
  });

  it("lists only the profile fields it has a value for", async () => {
    await renderPage();

    const labels = [...profileSection().querySelectorAll("label")].map(
      (label) => label.textContent
    );

    expect(labels).toEqual([
      "Name",
      "Email address",
      "Current role",
      "Status",
      "Created",
    ]);
  });

  it("shows no Last sign-in field, which nothing records", async () => {
    await renderPage();

    expect(screen.queryByText("Last sign-in")).toBeNull();
    expect(screen.queryByText("Not loaded")).toBeNull();
  });

  it("shows the operator's values beside their labels", async () => {
    await renderPage();

    const section = within(profileSection());

    expect(section.getByText(OPERATOR.name)).toBeDefined();
    expect(section.getByText(OPERATOR.email)).toBeDefined();
    expect(section.getByText("Super admin")).toBeDefined();
    expect(section.getByText("Active")).toBeDefined();
  });
});
