// @vitest-environment jsdom

import { ChevronDownIcon, ChevronUpIcon } from "@publira/icons";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { SortHead } from "./sort-head";

afterEach(cleanup);

const renderHead = (sorted: "asc" | "desc" | null) =>
  render(
    <table>
      <thead>
        <tr>
          <SortHead
            href="/analytics/revenue?sort=net&order=asc"
            sorted={sorted}
          >
            Net
          </SortHead>
        </tr>
      </thead>
    </table>
  );

describe("SortHead", () => {
  it("links to the sort a click picks", () => {
    renderHead("desc");

    expect(screen.getByRole("link", { name: "Net" }).getAttribute("href")).toBe(
      "/analytics/revenue?sort=net&order=asc"
    );
  });

  it.each([
    { ariaSort: "ascending", order: "asc" },
    { ariaSort: "descending", order: "desc" },
  ] as const)(
    "states that the table is sorted in $ariaSort order",
    ({ ariaSort, order }) => {
      renderHead(order);

      expect(screen.getByRole("columnheader").getAttribute("aria-sort")).toBe(
        ariaSort
      );
    }
  );

  it.each([
    { Icon: ChevronUpIcon, direction: "up", order: "asc" },
    { Icon: ChevronDownIcon, direction: "down", order: "desc" },
  ] as const)(
    "points the arrow $direction when the order is $order",
    ({ Icon, order }) => {
      renderHead(order);
      const { container } = render(<Icon />);
      const drawing = container.querySelector("path")?.getAttribute("d");

      expect(drawing).toBeTruthy();
      expect(
        screen.getByRole("link").querySelector("path")?.getAttribute("d")
      ).toBe(drawing);
    }
  );

  it("states that a column the table is not sorted by is unsorted", () => {
    renderHead(null);

    expect(screen.getByRole("columnheader").getAttribute("aria-sort")).toBe(
      "none"
    );
  });
});
