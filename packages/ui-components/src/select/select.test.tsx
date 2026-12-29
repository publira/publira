// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Select } from "./select";

const items = [
  { label: "Active", value: "active" },
  { label: "Suspended", value: "suspended" },
];

afterEach(() => {
  cleanup();
});

const choose = async (name: string) => {
  fireEvent.click(screen.getByRole("combobox", { name: "Status" }));
  fireEvent.keyDown(await screen.findByRole("option", { name }), {
    key: "Enter",
  });
};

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

  it("passes the value of the chosen item, not its label, to onValueChange", async () => {
    const onValueChange = vi.fn();
    render(
      <Select
        aria-label="Status"
        items={items}
        onValueChange={onValueChange}
        placeholder="All statuses"
      />
    );

    await choose("Suspended");

    expect(onValueChange).toHaveBeenCalledExactlyOnceWith(
      "suspended",
      expect.anything()
    );
    expect(screen.getByRole("combobox", { name: "Status" }).textContent).toBe(
      "Suspended"
    );
  });

  it("takes a choice without an onValueChange", async () => {
    render(
      <Select aria-label="Status" items={items} placeholder="All statuses" />
    );

    await choose("Active");

    expect(screen.getByRole("combobox", { name: "Status" }).textContent).toBe(
      "Active"
    );
  });
});
