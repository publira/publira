// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderServerComponent } from "#lib/render-server-component";
import type { SignInClient } from "#lib/sign-in-providers";

import LoginPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

// The Action is `"use server"`, so the module it lives in cannot be evaluated
// here at all.
vi.mock("./_lib/actions", () => ({ loginAction: vi.fn() }));

vi.mock("./_lib/provider-actions", () => ({
  startProviderLoginAction: vi.fn(),
}));

vi.mock("#lib/sign-in-providers", () => ({
  getSignInClients: () => Promise.resolve(clients),
}));

// The Help link reads the platform's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

/** The clients the platform has registered, as the mocked read answers. */
const clients: SignInClient[] = [];

const SETUP_DONE =
  "Your administrator account has been created. Sign in with it.";

const renderPage = (searchParams: Record<string, string>) =>
  renderServerComponent(
    <LoginPage
      params={Promise.resolve({ locale: "en" })}
      searchParams={Promise.resolve(searchParams)}
    />
  );

afterEach(() => {
  cleanup();
  clients.length = 0;
});

describe("LoginPage", () => {
  it("says the account was created after the first-run setup", async () => {
    await renderPage({ setup: "done" });

    expect(
      screen.getAllByRole("status").map((status) => status.textContent)
    ).toContainEqual(expect.stringContaining(SETUP_DONE));
  });

  it("shows no setup notice on a plain visit", async () => {
    await renderPage({});

    expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
    expect(screen.queryByText(SETUP_DONE)).toBeNull();
  });

  it("offers the providers the platform has a client for", async () => {
    clients.push({
      clientId: "google-client",
      directoryId: "",
      provider: "google",
    });
    await renderPage({});

    expect(
      screen.getByRole("button", { name: "Continue with Google" })
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Continue with Microsoft" })
    ).toBeNull();
  });
});
