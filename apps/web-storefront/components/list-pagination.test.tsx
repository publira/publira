// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as ListPagination from "./list-pagination";

vi.mock("#components/locale-link", () => ({
  LocaleLink: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: string }) => message,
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
      screen
        .getByRole("link", { name: "storefront.common.previous_page" })
        .getAttribute("href")
    ).toBe("/series?token=PREVIOUS");
    expect(
      screen
        .getByRole("link", { name: "storefront.common.next_page" })
        .getAttribute("href")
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
    expect(screen.getByText("storefront.common.previous_page")).toBeDefined();
    expect(screen.getByText("storefront.common.next_page")).toBeDefined();
  });
});
