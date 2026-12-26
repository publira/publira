// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderServerComponent } from "#lib/render-server-component";
import { getPlatformEndUser } from "#lib/users";
import type { PlatformEndUserSummary } from "#lib/users";

import UserDetailPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("#lib/users", () => ({
  getPlatformEndUser: vi.fn(),
}));

vi.mock("#lib/platform-settings", () => ({
  getPlatformDisplayTimeZone: () => Promise.resolve("UTC"),
}));

vi.mock("#lib/auth-session", () => ({
  verifyPlatformSession: () =>
    Promise.resolve({
      name: "Avery Quinn",
      publicId: "operator_001",
      role: "platform_super_admin",
    }),
}));

// The Actions are `"use server"`, so the module they live in cannot be
// evaluated here at all.
vi.mock("./_lib/actions", () => ({
  deleteEndUserAction: vi.fn(),
  suspendEndUserAction: vi.fn(),
  unsuspendEndUserAction: vi.fn(),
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

const READER = {
  createdAt: "2026-01-02T03:04:05Z",
  email: "riley.morgan@example.com",
  id: "22222222-2222-4222-8222-222222222222",
  name: "Riley Morgan",
  publicId: "user_0000001",
  status: "active",
  tenant: { name: "Northwind Comics", publicId: "tenant_00001" },
  tenantMember: false,
} satisfies PlatformEndUserSummary;

const renderPage = async (user: PlatformEndUserSummary) => {
  vi.mocked(getPlatformEndUser).mockResolvedValue({ ok: true, user });

  await renderServerComponent(
    <UserDetailPage params={Promise.resolve({ user_id: user.publicId })} />
  );
};

const moderationButtons = () =>
  ["Suspend", "Unsuspend", "Delete"].flatMap((name) =>
    screen.queryAllByRole("button", { name })
  );

afterEach(() => {
  cleanup();
});

describe("UserDetailPage", () => {
  it("offers Suspend and Delete on an active reader's page", async () => {
    await renderPage(READER);

    expect(screen.getByRole("button", { name: "Suspend" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Delete" })).toBeDefined();
    expect(
      screen.getByText(
        "Review this user's profile and tenant, and manage account status."
      )
    ).toBeDefined();
  });

  it("offers Unsuspend and Delete on a suspended reader's page", async () => {
    await renderPage({ ...READER, status: "suspended" });

    expect(screen.getByRole("button", { name: "Unsuspend" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Delete" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Suspend" })).toBeNull();
  });

  it("links the reader's tenant by name", async () => {
    await renderPage(READER);

    expect(
      screen
        .getByRole("link", { name: "Northwind Comics" })
        .getAttribute("href")
    ).toBe("/tenants/tenant_00001");
    expect(
      screen.queryByText("This user does not belong to any tenant.")
    ).toBeNull();
  });

  it("says so when the user belongs to no tenant", async () => {
    await renderPage({ ...READER, tenant: undefined });

    expect(
      screen.getByText("This user does not belong to any tenant.")
    ).toBeDefined();
    expect(screen.queryByRole("link", { name: "Northwind Comics" })).toBeNull();
  });

  it.each(["active", "suspended"])(
    "offers no moderation action on a %s tenant member's page and says where it is managed",
    async (status) => {
      await renderPage({ ...READER, status, tenantMember: true });

      expect(moderationButtons()).toEqual([]);
      expect(
        screen.getByText(
          "Review this user's profile and tenant. This account is a tenant member, so it is managed from its tenant's console and cannot be suspended or deleted here."
        )
      ).toBeDefined();
    }
  );
});
