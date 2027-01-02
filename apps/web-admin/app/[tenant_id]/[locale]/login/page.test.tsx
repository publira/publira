// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderServerComponent } from "#lib/render-server-component";
import type { SignInOptions } from "#lib/sign-in-providers";

import LoginPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadAdminMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadAdminMessages };
});

// The Action is `"use server"`, so the module it lives in cannot be evaluated
// here at all.
vi.mock("./_lib/actions", () => ({ loginAction: vi.fn() }));

// The control renders nothing until it is hydrated, which this markup never
// is; its own tests cover what it does then.
vi.mock("./_components/passkey-sign-in", () => ({
  PasskeySignIn: () => <button type="button">Sign in with a passkey</button>,
}));

vi.mock("./_lib/provider-actions", () => ({
  startProviderLoginAction: vi.fn(),
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT001"),
}));

vi.mock("#lib/sign-in-providers", () => ({
  getSignInOptions: () => Promise.resolve(options),
}));

vi.mock("#components/auth-screen-tenant-name", () => ({
  AuthScreenTenantName: () => "Comics",
}));

// The Help link reads the tenant's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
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

const renderPage = (searchParams: Record<string, string>) =>
  renderServerComponent(
    <LoginPage
      params={Promise.resolve({ locale: "en", tenant_id: "TENANT001" })}
      searchParams={Promise.resolve(searchParams)}
    />
  );

afterEach(() => {
  cleanup();
  options.clients = [];
  options.passwordSignInDisabled = false;
});

describe("LoginPage", () => {
  it("offers the password and a passkey without a client", async () => {
    await renderPage({});

    expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
    expect(screen.getByRole("link", { name: /Forgot/u })).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Sign in with a passkey" })
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: /^Continue with/u })
    ).toBeNull();
  });

  it("offers the providers the console has a client for", async () => {
    options.clients = [GOOGLE_CLIENT];
    await renderPage({});

    expect(
      screen.getByRole("button", { name: "Continue with Google" })
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Continue with Microsoft" })
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
  });

  it("leaves only the providers, and the notice, while the password sign-in is off", async () => {
    options.clients = [GOOGLE_CLIENT];
    options.passwordSignInDisabled = true;
    await renderPage({ reason: "session_revoked" });

    expect(
      screen.getByRole("button", { name: "Continue with Google" })
    ).toBeDefined();
    expect(screen.getByText(/^Your session has expired/u)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Sign in with a passkey" })
    ).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("link", { name: /Forgot/u })).toBeNull();
  });

  it("does not send an account that isn't linked to a password while there is none", async () => {
    options.clients = [GOOGLE_CLIENT];
    options.passwordSignInDisabled = true;
    await renderPage({ notice: "not_linked", provider: "google" });

    expect(
      screen.getByText(/^This Google account can't sign in/u).textContent
    ).not.toContain("password");
  });
});
