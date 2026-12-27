// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderServerComponent } from "#lib/render-server-component";
import type { SignInOptions } from "#lib/sign-in-providers";

import AcceptInvitePage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadAdminMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadAdminMessages };
});

vi.mock("./_lib/actions", () => ({ acceptInviteAction: vi.fn() }));

vi.mock("./_lib/provider-actions", () => ({
  startProviderAcceptAction: vi.fn(),
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT001"),
}));

vi.mock("#lib/auth", () => ({
  getTenantAdminInvitationState: () =>
    Promise.resolve({
      accountExists: false,
      email: "editor@example.com",
      role: "tenant_editor",
      status: "pending",
    }),
}));

vi.mock("#lib/sign-in-providers", () => ({
  getSignInOptions: () => Promise.resolve(options),
}));

// The Help link reads the tenant's Help policy through a cached read, which
// needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

/** How the tenant lets its members sign in, as the mocked read answers. */
const options: SignInOptions = { clients: [], passwordSignInDisabled: false };

const GOOGLE_CLIENT = {
  clientId: "google-client",
  directoryId: "",
  provider: "google",
} as const;

const renderPage = (searchParams: Record<string, string> = {}) =>
  renderServerComponent(
    <AcceptInvitePage
      params={Promise.resolve({ locale: "en", tenant_id: "TENANT001" })}
      searchParams={Promise.resolve({ token: "a".repeat(64), ...searchParams })}
    />
  );

const passwordFields = () => screen.queryAllByLabelText(/Password/u);

afterEach(() => {
  cleanup();
  options.clients = [];
  options.passwordSignInDisabled = false;
});

describe("AcceptInvitePage", () => {
  it("offers the form, and the providers the console has a client for beside it", async () => {
    options.clients = [GOOGLE_CLIENT];
    await renderPage();

    expect(passwordFields()).not.toHaveLength(0);
    expect(
      screen.getByRole("button", { name: "Continue with Google" })
    ).toBeDefined();
    expect(screen.getByText(/^Or accept with/u)).toBeDefined();
  });

  it("offers the providers alone while the password sign-in is off", async () => {
    options.clients = [GOOGLE_CLIENT];
    options.passwordSignInDisabled = true;
    await renderPage();

    expect(
      screen.getByRole("button", { name: "Continue with Google" })
    ).toBeDefined();
    expect(screen.getByText(/^Accept with one of these/u)).toBeDefined();
    expect(passwordFields()).toHaveLength(0);
  });

  it.each(["already_linked", "link_after_sign_in"])(
    "points at no form for %s while there is none",
    async (notice) => {
      options.clients = [GOOGLE_CLIENT];
      options.passwordSignInDisabled = true;
      await renderPage({ notice, provider: "google" });

      expect(
        screen.getByText(/^The invited account/u).textContent
      ).not.toContain("form");
    }
  );
});
