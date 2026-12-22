// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Select } from "./select";

const items = [
  { label: "Active", value: "active" },
  { label: "Suspended", value: "suspended" },
];

afterEach(() => {
  cleanup();
});

describe("Select", () => {
  it("names its trigger with aria-label, before and after a choice", () => {
    const { rerender } = render(
      <Select
        aria-label="Status"
        items={items}
        key="empty"
        placeholder="All statuses"
      />
    );

    expect(screen.getByRole("combobox", { name: "Status" }).textContent).toBe(
      "All statuses"
    );

    rerender(
      <Select
        aria-label="Status"
        defaultValue="active"
        items={items}
        key="chosen"
      />
    );

    expect(screen.getByRole("combobox", { name: "Status" }).textContent).toBe(
      "Active"
    );
  });
});
