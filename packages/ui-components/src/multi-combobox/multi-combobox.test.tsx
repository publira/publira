// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as MultiCombobox from ".";

afterEach(cleanup);

const Picker = ({
  items,
  onValueChange,
  value,
}: {
  items: readonly MultiCombobox.Item[];
  onValueChange: (nextValue: string[]) => void;
  value: readonly string[];
}) => (
  <MultiCombobox.Root items={items} onValueChange={onValueChange} value={value}>
    <MultiCombobox.InputGroup>
      <MultiCombobox.Chips>
        {(selected) => (
          <>
            {selected.map((item) => (
              <MultiCombobox.Chip item={item} key={item.value}>
                {item.label}
                <MultiCombobox.ChipRemove aria-label={`Remove ${item.label}`} />
              </MultiCombobox.Chip>
            ))}
            <MultiCombobox.Input aria-label="Genres" />
          </>
        )}
      </MultiCombobox.Chips>
    </MultiCombobox.InputGroup>
    <MultiCombobox.Popup>
      <MultiCombobox.Empty>No matching items.</MultiCombobox.Empty>
      <MultiCombobox.Items />
    </MultiCombobox.Popup>
  </MultiCombobox.Root>
);

const items = [
  { label: "Action", value: "action" },
  { label: "Comedy", value: "comedy" },
] as const;

describe("MultiCombobox with a selected value missing from items", () => {
  it("shows the missing value as a chip named by the value", () => {
    render(
      <Picker
        items={items}
        onValueChange={vi.fn()}
        value={["action", "deleted-genre"]}
      />
    );

    expect(screen.getByRole("button", { name: "Remove Action" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Remove deleted-genre" })
    ).toBeTruthy();
  });

  it("keeps the missing value when another chip is removed", () => {
    const onValueChange = vi.fn();
    render(
      <Picker
        items={items}
        onValueChange={onValueChange}
        value={["action", "deleted-genre"]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove Action" }));

    expect(onValueChange).toHaveBeenLastCalledWith(["deleted-genre"]);
  });

  it("keeps the missing value when another item is added", async () => {
    const onValueChange = vi.fn();
    render(
      <Picker
        items={items}
        onValueChange={onValueChange}
        value={["action", "deleted-genre"]}
      />
    );

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Genres" }), {
      key: "ArrowDown",
    });
    fireEvent.click(await screen.findByRole("option", { name: "Comedy" }));

    expect(onValueChange).toHaveBeenLastCalledWith([
      "action",
      "deleted-genre",
      "comedy",
    ]);
  });

  it("removes the missing value when its own chip is removed", () => {
    const onValueChange = vi.fn();
    render(
      <Picker
        items={items}
        onValueChange={onValueChange}
        value={["action", "deleted-genre"]}
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Remove deleted-genre" })
    );

    expect(onValueChange).toHaveBeenLastCalledWith(["action"]);
  });
});
