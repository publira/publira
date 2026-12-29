// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as Combobox from ".";
import * as MultiCombobox from "../multi-combobox";

const items = [
  { label: "Apple", value: "apple" },
  { label: "Banana", value: "banana" },
] as const;

afterEach(cleanup);

const SingleCombobox = ({
  initialValue = "",
  onSearch,
  onValueChange,
}: {
  initialValue?: string;
  onSearch?: (query: string) => void;
  onValueChange?: (nextValue: string) => void;
}) => {
  const [value, setValue] = useState(initialValue);

  return (
    <Combobox.Root
      items={items}
      onSearch={onSearch}
      onValueChange={(nextValue) => {
        onValueChange?.(nextValue);
        setValue(nextValue);
      }}
      value={value}
    >
      <Combobox.Input aria-label="Label" />
      <Combobox.Popup>
        <Combobox.Empty>No matching items.</Combobox.Empty>
        <Combobox.Items />
      </Combobox.Popup>
    </Combobox.Root>
  );
};

const Multi = ({
  onSearch,
  onValueChange,
}: {
  onSearch?: (query: string) => void;
  onValueChange?: (nextValue: string[]) => void;
}) => {
  const [value, setValue] = useState<string[]>([]);

  return (
    <MultiCombobox.Root
      items={items}
      onSearch={onSearch}
      onValueChange={(nextValue) => {
        onValueChange?.(nextValue);
        setValue(nextValue);
      }}
      value={value}
    >
      <MultiCombobox.InputGroup>
        <MultiCombobox.Chips>
          {(selected) => (
            <>
              {selected.map((item) => (
                <MultiCombobox.Chip item={item} key={item.value}>
                  {item.label}
                  <MultiCombobox.ChipRemove
                    aria-label={`Remove ${item.label}`}
                  />
                </MultiCombobox.Chip>
              ))}
              <MultiCombobox.Input aria-label="Creators" />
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
};

const inputNamed = (name: string) =>
  screen.getByRole<HTMLInputElement>("combobox", { name });

const choose = async (input: HTMLInputElement, name: string) => {
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name }));
};

describe("Combobox input slots", () => {
  it("names the single-select input from the aria-label written on the slot", () => {
    render(<SingleCombobox />);

    expect(screen.getByRole("combobox", { name: "Label" })).toBeTruthy();
  });

  it("names the multi-select input from the aria-label written on the slot", () => {
    render(<Multi />);

    expect(screen.getByRole("combobox", { name: "Creators" })).toBeTruthy();
  });
});

describe("Combobox selection", () => {
  it("passes the value of the chosen item to onValueChange and shows its label", async () => {
    const onValueChange = vi.fn();
    render(<SingleCombobox onValueChange={onValueChange} />);

    await choose(inputNamed("Label"), "Banana");

    expect(onValueChange).toHaveBeenCalledExactlyOnceWith("banana");
    expect(inputNamed("Label").value).toBe("Banana");
  });

  it("passes an empty value to onValueChange when the text is cleared", () => {
    const onValueChange = vi.fn();
    render(
      <SingleCombobox initialValue="apple" onValueChange={onValueChange} />
    );
    expect(inputNamed("Label").value).toBe("Apple");

    fireEvent.change(inputNamed("Label"), { target: { value: "" } });

    expect(onValueChange).toHaveBeenCalledExactlyOnceWith("");
  });

  it("shows a value missing from items as no selection", () => {
    render(<SingleCombobox initialValue="deleted" />);

    expect(inputNamed("Label").value).toBe("");
  });

  it("narrows the options to the typed text, and says so when none is left", async () => {
    render(<SingleCombobox />);
    const input = inputNamed("Label");
    fireEvent.keyDown(input, { key: "ArrowDown" });

    fireEvent.change(input, { target: { value: "ban" } });
    expect(await screen.findByRole("option", { name: "Banana" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Apple" })).toBeNull();
    expect(screen.queryByText("No matching items.")).toBeNull();

    fireEvent.change(input, { target: { value: "cherry" } });
    expect(await screen.findByText("No matching items.")).toBeTruthy();
    expect(screen.queryByRole("option")).toBeNull();
  });
});

describe("MultiCombobox selection", () => {
  it("adds a chip for each chosen item, and takes one away with its remove button", async () => {
    const onValueChange = vi.fn();
    render(<Multi onValueChange={onValueChange} />);

    await choose(inputNamed("Creators"), "Apple");
    expect(onValueChange).toHaveBeenLastCalledWith(["apple"]);

    await choose(inputNamed("Creators"), "Banana");
    expect(onValueChange).toHaveBeenLastCalledWith(["apple", "banana"]);

    fireEvent.click(screen.getByRole("button", { name: "Remove Apple" }));
    expect(onValueChange).toHaveBeenLastCalledWith(["banana"]);
    expect(screen.queryByRole("button", { name: "Remove Apple" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove Banana" })).toBeTruthy();
  });

  it("says so when no option matches the typed text", async () => {
    render(<Multi />);
    const input = inputNamed("Creators");
    fireEvent.keyDown(input, { key: "ArrowDown" });

    fireEvent.change(input, { target: { value: "cherry" } });

    expect(await screen.findByText("No matching items.")).toBeTruthy();
    expect(screen.queryByRole("option")).toBeNull();
  });
});

describe("Combobox onSearch", () => {
  it("is not called when an item is chosen", async () => {
    const onSearch = vi.fn();
    render(<SingleCombobox onSearch={onSearch} />);

    await choose(inputNamed("Label"), "Apple");

    expect(inputNamed("Label").value).toBe("Apple");
    expect(onSearch).not.toHaveBeenCalled();
  });

  it("passes the typed text to onSearch", () => {
    const onSearch = vi.fn();
    render(
      <Combobox.Root
        items={items}
        onSearch={onSearch}
        onValueChange={vi.fn()}
        value=""
      >
        <Combobox.Input aria-label="Label" />
        <Combobox.Popup>
          <Combobox.Empty>No matching items.</Combobox.Empty>
          <Combobox.Items />
        </Combobox.Popup>
      </Combobox.Root>
    );

    fireEvent.change(screen.getByRole("combobox", { name: "Label" }), {
      target: { value: "app" },
    });

    expect(onSearch).toHaveBeenCalledWith("app");
  });
});

const SearchingMulti = ({
  onSearch,
  searchItems,
}: {
  onSearch: (query: string) => void;
  searchItems: readonly MultiCombobox.Item[];
}) => (
  <MultiCombobox.Root
    items={searchItems}
    onSearch={onSearch}
    onValueChange={vi.fn()}
    value={[]}
  >
    <MultiCombobox.InputGroup>
      <MultiCombobox.Chips>
        {() => <MultiCombobox.Input aria-label="Actors" />}
      </MultiCombobox.Chips>
    </MultiCombobox.InputGroup>
    <MultiCombobox.Popup>
      <MultiCombobox.Empty>No matching items.</MultiCombobox.Empty>
      <MultiCombobox.Items />
    </MultiCombobox.Popup>
  </MultiCombobox.Root>
);

describe("MultiCombobox onSearch", () => {
  it("passes an empty text to onSearch when choosing an item clears the typed one", async () => {
    const onSearch = vi.fn();
    render(<Multi onSearch={onSearch} />);
    const input = inputNamed("Creators");
    fireEvent.change(input, { target: { value: "app" } });

    await choose(input, "Apple");

    expect(screen.getByRole("button", { name: "Remove Apple" })).toBeTruthy();
    expect(input.value).toBe("");
    expect(onSearch.mock.calls).toEqual([["app"], [""]]);
  });

  it("passes the typed text to onSearch", () => {
    const onSearch = vi.fn();
    render(<SearchingMulti onSearch={onSearch} searchItems={items} />);

    fireEvent.change(screen.getByRole("combobox", { name: "Actors" }), {
      target: { value: "app" },
    });

    expect(onSearch).toHaveBeenCalledWith("app");
  });

  it("offers what the search found even when its label does not hold the text", async () => {
    render(
      <SearchingMulti
        onSearch={vi.fn()}
        searchItems={[{ label: "Ada (USER001)", value: "USER001" }]}
      />
    );

    const input = screen.getByRole("combobox", { name: "Actors" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.change(input, {
      target: { value: "ada@example.com" },
    });

    expect(
      await screen.findByRole("option", { name: "Ada (USER001)" })
    ).toBeTruthy();
  });
});
