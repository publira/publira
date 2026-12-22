// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettingsTabs } from "./settings-tabs";

const labels = {
  basic: "General",
  follows: "Follows",
  notifications: "Notifications",
  security: "Security",
};

const mockUsePathname = vi.hoisted(() => vi.fn(() => "/settings"));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ locale: "en" }),
  usePathname: () => mockUsePathname(),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  } & ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
});

const renderTabs = (pathname: string) => {
  mockUsePathname.mockReturnValue(pathname);
  render(<SettingsTabs aria-label="Settings sections" labels={labels} />);
};

const currentTabNames = () =>
  screen
    .getAllByRole("link", { current: "page" })
    .map((link) => link.textContent);

describe("SettingsTabs", () => {
  it("Provide navigation to follow list", () => {
    renderTabs("/settings");

    expect(
      screen.getByRole("link", { name: "Follows" }).getAttribute("href")
    ).toBe("/settings/follows");
  });

  it("names the navigation", () => {
    renderTabs("/settings");

    expect(
      screen.getByRole("navigation", { name: "Settings sections" })
    ).toBeTruthy();
  });

  it.each([
    ["/settings", "General"],
    ["/settings/follows", "Follows"],
    ["/settings/notifications", "Notifications"],
    ["/settings/security", "Security"],
  ])("marks only the open tab as the current page on %s", (pathname, name) => {
    renderTabs(pathname);

    expect(currentTabNames()).toEqual([name]);
  });

  // A prerendered shell reports the rewritten pathname, so the selected tab
  // must not depend on which of the two shapes `usePathname()` returns.
  it("The selected tab does not change even after rewriting the path", () => {
    renderTabs("/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/en/settings/follows");

    expect(currentTabNames()).toEqual(["Follows"]);
  });
});
