// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CampaignBannerTabNav } from "./campaign-banner-tab-nav";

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

describe("CampaignBannerTabNav", () => {
  it("names the row as navigation and marks the open tab as the current page", async () => {
    render(
      await CampaignBannerTabNav({
        campaignBannerId: "banner-1",
        current: "eye-catch",
      })
    );

    const nav = screen.getByRole("navigation", {
      name: "Campaign banner sections",
    });

    const current = nav.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toBe("Image");
    expect(current[0]?.getAttribute("href")).toBe(
      "/campaign-banners/banner-1?tab=eye-catch"
    );
  });
});
