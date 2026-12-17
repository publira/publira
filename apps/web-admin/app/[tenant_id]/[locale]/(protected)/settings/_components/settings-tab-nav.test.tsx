// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettingsTabNav } from "./settings-tab-nav";

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    // `GroupNav.Link` keeps the scroll position, which an `<a>` has no attribute for.
    scroll: _scroll,
    ...props
  }: ComponentProps<"a"> & { scroll?: boolean }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
});

describe("SettingsTabNav", () => {
  it("names the row as navigation and marks the open tab as the current page", async () => {
    render(await SettingsTabNav({ current: "policy" }));

    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    const current = nav.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toBe("Limits and retention");
    expect(current[0]?.getAttribute("href")).toBe("/settings/policy");
  });

  it("lists only the tenant settings tabs", async () => {
    render(await SettingsTabNav({ current: "basic" }));

    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["General", "Limits and retention", "Reader icons"]
    );
  });

  it("keeps the personal account settings out of the tabs", async () => {
    render(await SettingsTabNav({ current: "basic" }));

    expect(screen.queryByRole("link", { name: "Account settings" })).toBeNull();
    expect(
      screen
        .getAllByRole("link")
        .some((link) => link.getAttribute("href") === "/settings/account")
    ).toBe(false);
  });
});
