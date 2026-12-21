// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { HelpLinkPolicy } from "#lib/help-link-policy-shared";
import { renderServerComponent } from "#lib/render-server-component";

import { ConsoleHelpLink } from "./console-help-link";

const { mockReadHelpLinkPolicy } = vi.hoisted(() => ({
  mockReadHelpLinkPolicy: vi.fn<() => Promise<HelpLinkPolicy | null>>(),
}));

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("#lib/help", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/help")>()),
  readHelpLinkPolicy: mockReadHelpLinkPolicy,
}));

afterEach(cleanup);

describe("ConsoleHelpLink", () => {
  it("opens the screen's section of the official documentation in a new tab", async () => {
    mockReadHelpLinkPolicy.mockResolvedValueOnce({
      customBaseUrl: "",
      mode: "official",
    });

    await renderServerComponent(
      <ConsoleHelpLink href="/operations/tenants#creating-a-tenant">
        Create tenant
      </ConsoleHelpLink>
    );

    const link = screen.getByRole("link", {
      name: "Help for Create tenant (opens in a new tab)",
    });

    expect(link.getAttribute("href")).toMatch(
      /^https:\/\/www\.publira\.dev\/docs\/[^/]+\/operations\/tenants#creating-a-tenant$/u
    );
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("leads under a custom base", async () => {
    mockReadHelpLinkPolicy.mockResolvedValueOnce({
      customBaseUrl: "/help",
      mode: "custom",
    });

    await renderServerComponent(
      <ConsoleHelpLink href="/operations/tenants">Tenants</ConsoleHelpLink>
    );

    expect(screen.getByRole("link").getAttribute("href")).toMatch(
      /^\/help\/en\/[^/]+\/operations\/tenants$/u
    );
  });

  it("renders nothing when Help is turned off", async () => {
    mockReadHelpLinkPolicy.mockResolvedValueOnce({
      customBaseUrl: "",
      mode: "disabled",
    });

    await renderServerComponent(
      <ConsoleHelpLink href="/operations/platform-console">
        Sign in
      </ConsoleHelpLink>
    );

    expect(screen.queryByRole("link")).toBeNull();
  });

  it("renders nothing while there is no policy to follow", async () => {
    mockReadHelpLinkPolicy.mockResolvedValueOnce(null);

    await renderServerComponent(
      <ConsoleHelpLink href="/operations/platform-console#the-first-operator">
        Set up
      </ConsoleHelpLink>
    );

    expect(screen.queryByRole("link")).toBeNull();
  });
});
