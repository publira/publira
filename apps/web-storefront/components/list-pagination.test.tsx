// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as ListPagination from "./list-pagination";

vi.mock("#components/locale-link", () => ({
  LocaleLink: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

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

afterEach(() => {
  cleanup();
});

describe("ListPagination", () => {
  it("links each direction that has a page under the shared wording", () => {
    render(
      <ListPagination.Root aria-label="Series pagination">
        <ListPagination.Previous href="/series?token=PREVIOUS" />
        <ListPagination.Next href="/series?token=NEXT" />
      </ListPagination.Root>
    );

    expect(
      screen.getByRole("navigation", { name: "Series pagination" })
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Previous page" }).getAttribute("href")
    ).toBe("/series?token=PREVIOUS");
    expect(
      screen.getByRole("link", { name: "Next page" }).getAttribute("href")
    ).toBe("/series?token=NEXT");
  });

  it("keeps the wording without a link at either end of the list", () => {
    render(
      <ListPagination.Root aria-label="Series pagination">
        <ListPagination.Previous href="" />
        <ListPagination.Next href="" />
      </ListPagination.Root>
    );

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Previous page")).toBeDefined();
    expect(screen.getByText("Next page")).toBeDefined();
  });
});
