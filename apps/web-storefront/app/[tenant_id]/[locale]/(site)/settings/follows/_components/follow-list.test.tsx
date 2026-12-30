// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FollowListItem } from "#lib/follow-list";

import { FollowList } from "./follow-list";

// `<Message>` is an async Server Component, which the client renderer cannot
// mount. It resolves through the real catalog here, so the assertions stay on
// the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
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

// `getLocale()` reads `next/root-params`, which only the Next.js compiler can
// provide. The catalog is the real one, so the assertions stay on the copy a
// reader actually sees.
vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
  loadStorefrontMessages: () => Promise.resolve(sharedCatalog("en")),
}));

vi.mock("./unfollow-button", () => ({
  UnfollowButton: ({
    "aria-label": ariaLabel,
    targetId,
  }: {
    "aria-label": string;
    targetId: string;
  }) => <button type="button">{`${ariaLabel} ${targetId}`}</button>,
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const follow = (overrides: Partial<FollowListItem> = {}): FollowListItem => ({
  followedAt: "2026-06-01T00:00:00Z",
  href: "/series/SERIES01",
  publicId: "SERIES01",
  targetId: "SERIES01-ID",
  targetKind: "series",
  title: "Published Series",
  titleLocale: "en",
  ...overrides,
});

/**
 * The component is an async Server Component, which the client renderer cannot
 * mount on its own: awaiting it here hands `render` the element tree it
 * produced.
 */
const renderList = async (
  props: Partial<ComponentProps<typeof FollowList>> = {}
) => {
  const list = await FollowList({
    items: [],
    nextToken: "",
    previousToken: "",
    tenantId,
    timeZone: "UTC",
    token: "",
    ...props,
  });

  render(list);
};

afterEach(() => {
  cleanup();
});

describe("FollowList", () => {
  it("says the reader follows nothing, and links to the catalog, when the first page is empty", async () => {
    await renderList();

    expect(
      screen.getByText("You are not following any series or authors.")
    ).toBeDefined();
    expect(
      screen.getByText(
        /Anything that stops being published drops off the list/u
      )
    ).toBeDefined();
    expect(screen.queryByLabelText("Follows pagination")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Browse series" }).getAttribute("href")
    ).toBe("/series");
  });

  it("says only this page is empty, and links back, when a later page is empty", async () => {
    await renderList({ previousToken: "previous", token: "current" });

    expect(
      screen.getByText("There are no follows on this page.")
    ).toBeDefined();
    const previous = screen.getByRole("link", { name: "Previous page" });
    expect(previous.getAttribute("href")).toBe(
      "/settings/follows?token=previous"
    );
  });

  it("draws the followed series and authors with links to their pages and buttons to unfollow them", async () => {
    await renderList({
      items: [
        follow(),
        follow({
          followedAt: "2026-05-31T00:00:00Z",
          href: "/creators/CREATOR01",
          publicId: "CREATOR01",
          targetId: "CREATOR01-ID",
          targetKind: "creator",
          title: "Published Creator",
          titleLocale: undefined,
        }),
      ],
      nextToken: "next",
      previousToken: "previous",
    });

    const seriesLink = screen.getByRole("link", { name: "Published Series" });
    expect(seriesLink.getAttribute("href")).toBe("/series/SERIES01");
    const creatorLink = screen.getByRole("link", { name: "Published Creator" });
    expect(creatorLink.getAttribute("href")).toBe("/creators/CREATOR01");
    expect(screen.getByText("Series")).toBeDefined();
    // The kind label is the word the catalog shows for a creator.
    expect(screen.getByText("Author")).toBeDefined();
    expect(screen.getByText("Jun 1, 2026, 12:00 AM")).toBeDefined();
    expect(
      screen.getByText("Unfollow Published Series SERIES01-ID")
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Previous page" }).getAttribute("href")
    ).toBe("/settings/follows?token=previous");
    expect(
      screen.getByRole("link", { name: "Next page" }).getAttribute("href")
    ).toBe("/settings/follows?token=next");
  });

  it("marks a series title with the language it is written in", async () => {
    await renderList({
      items: [
        follow({ titleLocale: "ja" }),
        follow({
          href: "/creators/CREATOR01",
          publicId: "CREATOR01",
          targetId: "CREATOR01-ID",
          targetKind: "creator",
          title: "Published Creator",
          titleLocale: undefined,
        }),
      ],
    });

    expect(
      screen
        .getByRole("heading", { name: "Published Series" })
        .getAttribute("lang")
    ).toBe("ja");
    expect(
      screen
        .getByRole("heading", { name: "Published Creator" })
        .hasAttribute("lang")
    ).toBe(false);
  });

  it("shows the error alone, without the empty state, when the list cannot be read", async () => {
    await renderList({
      listErrorMessage: "Could not load your follows.",
      nextToken: "next",
      previousToken: "previous",
    });

    const sectionError = screen.getByRole("alert");
    expect(sectionError.textContent).toContain(
      "Could not display your follows"
    );
    expect(sectionError.textContent).toContain("Could not load your follows.");
    expect(
      screen.queryByText("You are not following any series or authors.")
    ).toBeNull();
    expect(screen.queryByLabelText("Follows pagination")).toBeNull();
  });
});
