// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import {
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import type { SeriesCreatorCredit } from "../series-types";
import * as SeriesCreatorCredits from "./series-creator-credits-field";

// The save button sits outside this field, in the form around it, so what the
// field tells it is read here instead.
const savable = vi.hoisted(() => ({
  onChange: (_savable: boolean): void => undefined,
}));

vi.mock("#components/submit-gate", () => ({
  useSetSubmittable: () => (next: boolean) => savable.onChange(next),
}));

vi.mock("#lib/messages", () => ({
  getMessagesFor: () =>
    Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
  loadAdminMessages: () => Promise.resolve(sharedCatalog("en")),
}));

vi.mock("#components/client-message", () => ({
  ClientMessage: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
  useClientMessages: () => bindMessages(sharedCatalog("en"), "en"),
}));

// The real combobox drops a floating popup jsdom cannot drive, and what is
// under test is which options this field offers and what it does with the one
// that is chosen — so it stands in as a native control, rendered through
// `Input` so that its Field names it. The blank entry is what "nothing picked
// yet" is.
vi.mock("@publira/ui-components/combobox", async () => {
  const { Input } = await import("@publira/ui-components/input");

  return {
    Empty: () => null,
    Input: () => null,
    Items: () => null,
    Popup: () => null,
    Root: ({
      disabled,
      items,
      onValueChange,
      value,
    }: {
      children: ReactNode;
      disabled?: boolean;
      items: { label: string; value: string }[];
      onValueChange: (next: string) => void;
      value: string;
    }) => (
      <Input
        disabled={disabled}
        onChange={(event) => onValueChange(event.target.value)}
        render={
          <select>
            <option value="">-</option>
            {items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        }
        value={value}
      />
    ),
  };
});

// dnd-kit measures the elements it sorts, which jsdom cannot do. Dragging is
// covered by the e2e suite; here the provider and the handle only have to
// render, so the list around them can be asserted on.
vi.mock("@dnd-kit/react", () => ({
  DragDropProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@dnd-kit/react/sortable", () => ({
  useSortable: () => ({
    handleRef: vi.fn(),
    isDragging: false,
    ref: vi.fn(),
  }),
}));

const creators = [
  { id: "CREATOR001", name: "Original A" },
  { id: "CREATOR002", name: "Artist B" },
  { id: "CREATOR003", name: "Artist C" },
];

const creatorRoles = [
  { id: "ROLE001", name: "Original Author" },
  { id: "ROLE002", name: "Artist" },
];

interface RenderOptions {
  sharesLocked?: boolean;
  /** The role list failed to load, and arrives empty. */
  creatorRolesUnavailable?: boolean;
  /** The author list failed to load, and arrives empty. */
  creatorsUnavailable?: boolean;
}

const render = (
  initialCredits: SeriesCreatorCredit[],
  onSavableChange: (next: boolean) => void = vi.fn(),
  {
    sharesLocked = false,
    creatorRolesUnavailable = false,
    creatorsUnavailable = false,
  }: RenderOptions = {}
) => {
  savable.onChange = onSavableChange;

  return renderBase(
    <SeriesCreatorCredits.Editor
      creatorRoles={creatorRolesUnavailable ? [] : creatorRoles}
      creatorRolesUnavailable={creatorRolesUnavailable}
      creators={creatorsUnavailable ? [] : creators}
      creatorsUnavailable={creatorsUnavailable}
      initialCredits={initialCredits}
      sharesLocked={sharesLocked}
    />,
    {
      wrapper: ({ children }) => (
        <AdminLocaleTestProvider locale="en">
          {children}
        </AdminLocaleTestProvider>
      ),
    }
  );
};

/** What the form would post, which is the list the API stores in this order. */
const postedCredits = (): SeriesCreatorCredit[] => {
  const field = document.querySelector<HTMLInputElement>(
    'input[name="creator_credits"]'
  );

  if (!field) {
    throw new Error("the credits field is not on screen");
  }

  // SAFETY: the editor writes the field as the JSON of its credit rows.
  return JSON.parse(field.value) as SeriesCreatorCredit[];
};

const creatorPicker = (position: number) =>
  screen.getByRole<HTMLSelectElement>("combobox", {
    name: `Author ${position}`,
  });

const rolePicker = (position: number) =>
  screen.getByRole<HTMLSelectElement>("combobox", { name: `Role ${position}` });

const shareInput = (position: number) =>
  screen.getByRole<HTMLInputElement>("textbox", {
    name: `Share of author ${position}`,
  });

/** The authors, in the order the rows are on screen. */
const namesOnScreen = () =>
  screen
    .getAllByRole<HTMLSelectElement>("combobox", { name: /^Author \d+$/u })
    .map((control) => control.selectedOptions[0]?.textContent);

/** The roles on offer; the mock's blank entry is not one of them. */
const optionLabels = (control: HTMLSelectElement) =>
  [...control.options].flatMap((option) =>
    option.value === "" ? [] : [option.textContent]
  );

/** The editor as a tenant editor sees it, the shares locked. */
const renderLocked = (initialCredits: SeriesCreatorCredit[]) =>
  render(initialCredits, vi.fn(), { sharesLocked: true });

afterEach(cleanup);

describe("SeriesCreatorCredits.Editor", () => {
  // The API reads the credits back grouped by role priority and orders a save
  // the same way, so nothing here re-sorts them — a row that sorted itself the
  // moment its author was chosen would move out from under the editor.
  it("keeps the order it was given and posts it unchanged", () => {
    const credits = [
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 },
      { creatorId: "CREATOR003", roleId: "ROLE002", shareBps: 0 },
      { creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 },
    ];

    render(credits);

    expect(namesOnScreen()).toEqual(["Original A", "Artist C", "Artist B"]);
    expect(postedCredits()).toEqual(credits);
  });

  // The row an editor is filling in stays where the Add button put it, which
  // is the end of the list, whatever role it ends up stating.
  it("leaves a new row at the end while it is being filled in", () => {
    render([{ creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 }]);

    fireEvent.click(screen.getByRole("button", { name: "Add author" }));
    fireEvent.change(creatorPicker(2), { target: { value: "CREATOR001" } });

    expect(namesOnScreen()).toEqual(["Artist B", "Original A"]);
    expect(postedCredits()).toEqual([
      { creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 },
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 },
    ]);
  });

  // Neither picker carries a visible label — the value in the box is the
  // answer — so the only thing that names them for a screen reader is the
  // visually hidden label `Field` ties to each one.
  it("names both pickers on a row after the position it sits at", () => {
    render([
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 },
      { creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 },
    ]);

    expect(creatorPicker(1).value).toBe("CREATOR001");
    expect(rolePicker(1).value).toBe("ROLE001");
    expect(creatorPicker(2).value).toBe("CREATOR002");
    expect(rolePicker(2).value).toBe("ROLE002");
  });

  // Correcting a credit is changing the row, not deleting it and writing it
  // again — the author is a picker for as long as the row exists.
  it("re-credits a row by changing the author on it", () => {
    render([{ creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 }]);

    fireEvent.change(creatorPicker(1), { target: { value: "CREATOR003" } });

    expect(postedCredits()).toEqual([
      { creatorId: "CREATOR003", roleId: "ROLE002", shareBps: 0 },
    ]);
  });

  it("re-credits a row by changing the role on it", () => {
    render([{ creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 }]);

    fireEvent.change(rolePicker(1), { target: { value: "ROLE001" } });

    expect(postedCredits()).toEqual([
      { creatorId: "CREATOR002", roleId: "ROLE001", shareBps: 0 },
    ]);
  });

  // A row exists before it says anything, so the form has to stay savable
  // while one is still being filled in.
  it("opens an empty row and posts it only once it names a credit", () => {
    render([]);

    fireEvent.click(screen.getByRole("button", { name: "Add author" }));

    expect(creatorPicker(1).value).toBe("");
    expect(postedCredits()).toEqual([]);

    fireEvent.change(creatorPicker(1), { target: { value: "CREATOR002" } });

    expect(postedCredits()).toEqual([
      { creatorId: "CREATOR002", roleId: "ROLE001", shareBps: 0 },
    ]);
  });

  // The pair is the identity of a credit, so the same person can be credited
  // twice under two roles. The API refuses the same pair twice, and the role
  // that would repeat one is simply not offered.
  it("keeps offering the roles an author does not hold yet", () => {
    render([{ creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 }]);

    fireEvent.click(screen.getByRole("button", { name: "Add author" }));
    fireEvent.change(creatorPicker(2), { target: { value: "CREATOR001" } });

    expect(optionLabels(rolePicker(2))).toEqual(["Artist"]);
    expect(postedCredits()).toEqual([
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 },
      { creatorId: "CREATOR001", roleId: "ROLE002", shareBps: 0 },
    ]);
  });

  it("says so when an author holds every role already", () => {
    render([
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 },
      { creatorId: "CREATOR001", roleId: "ROLE002", shareBps: 0 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Add author" }));
    fireEvent.change(creatorPicker(3), { target: { value: "CREATOR001" } });

    expect(
      screen.getByText("This author is already credited in every role.")
    ).toBeDefined();
    // Nothing left to credit them in, so the row states no credit yet.
    expect(postedCredits()).toHaveLength(2);
  });

  // Only the handle drags, so the pickers inside the row still take a pointer.
  // The drag itself is an e2e concern; what belongs here is that every row
  // offers the handle at all.
  it("gives every row a drag handle", () => {
    render([
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 },
      { creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 },
    ]);

    expect(
      screen.getByRole("button", { name: "Reorder author 1" })
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Reorder author 2" })
    ).toBeDefined();
  });

  it("drops the credit the remove button sits on", () => {
    render([
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 },
      { creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Remove author 2" }));

    expect(postedCredits()).toEqual([
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 },
    ]);
  });

  it("opens a stored share as the percentage it stands for", () => {
    render([
      {
        creatorId: "CREATOR001",
        roleId: "ROLE001",
        shareBps: 3333,
      },
      { creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 },
    ]);

    expect(shareInput(1).value).toBe("33.33");
    expect(shareInput(2).value).toBe("0");
  });

  it("shows the publisher's remainder and posts the shares in basis points", () => {
    const onSavableChange = vi.fn();
    render(
      [
        { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 },
        { creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 },
      ],
      onSavableChange
    );

    fireEvent.change(shareInput(1), { target: { value: "30" } });
    fireEvent.change(shareInput(2), { target: { value: "20" } });

    expect(screen.getByText("Authors 50% · Publisher 50%")).toBeDefined();
    expect(postedCredits().map((credit) => credit.shareBps)).toEqual([
      3000, 2000,
    ]);
    expect(onSavableChange).toHaveBeenLastCalledWith(true);
  });

  // A float product would post 3332.9999999999995 or 3333.3; the API takes an
  // integer.
  it("converts two decimal places to a whole number of basis points", () => {
    render([{ creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 }]);

    fireEvent.change(shareInput(1), { target: { value: "33.33" } });

    expect(postedCredits()).toEqual([
      {
        creatorId: "CREATOR001",
        roleId: "ROLE001",
        shareBps: 3333,
      },
    ]);
  });

  it("names the excess and blocks the save when the shares pass 100%", () => {
    const onSavableChange = vi.fn();
    render(
      [
        { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 },
        { creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 },
      ],
      onSavableChange
    );

    fireEvent.change(shareInput(1), { target: { value: "60" } });
    fireEvent.change(shareInput(2), { target: { value: "50" } });

    expect(
      screen.getByText(
        "The shares add up to 110%, 10% over 100%. Lower them to save."
      )
    ).toBeDefined();
    expect(onSavableChange).toHaveBeenLastCalledWith(false);

    // Removing a row is the other edit that moves the sum.
    fireEvent.click(screen.getByRole("button", { name: "Remove author 1" }));

    expect(onSavableChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByText("Authors 50% · Publisher 50%")).toBeDefined();
  });

  it("blocks the save while a share box holds something that is not a share", () => {
    const onSavableChange = vi.fn();
    render(
      [{ creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 }],
      onSavableChange
    );

    fireEvent.change(shareInput(1), { target: { value: "12.345" } });

    expect(shareInput(1).getAttribute("aria-invalid")).toBe("true");
    expect(
      screen.getByText(
        "Enter each share as a percentage from 0 to 100, with up to two decimal places."
      )
    ).toBeDefined();
    expect(onSavableChange).toHaveBeenLastCalledWith(false);
  });

  describe("with the shares locked, as an editor sees it", () => {
    const paidAndUnpaid = [
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 3000 },
      { creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 },
    ];

    it("shows each share without letting it be typed over", () => {
      renderLocked(paidAndUnpaid);

      expect(shareInput(1).value).toBe("30");
      expect(shareInput(1).readOnly).toBe(true);
      expect(shareInput(2).readOnly).toBe(true);
      expect(screen.getByText("Authors 30% · Publisher 70%")).toBeDefined();
      expect(
        screen.getByText(/^Only a tenant admin can change a share\./u)
      ).toBeDefined();
    });

    // Dropping a paid credit or putting someone else in its place moves the
    // payout as surely as a new share does, so the API refuses both.
    it("keeps who a paid credit names and leaves it on the list", () => {
      renderLocked(paidAndUnpaid);

      expect(creatorPicker(1).disabled).toBe(true);
      expect(rolePicker(1).disabled).toBe(true);
      expect(
        screen.getByRole<HTMLButtonElement>("button", {
          name: "Remove author 1",
        }).disabled
      ).toBe(true);
    });

    it("lets an unpaid credit be re-credited and removed", () => {
      renderLocked(paidAndUnpaid);

      expect(creatorPicker(2).disabled).toBe(false);
      expect(rolePicker(2).disabled).toBe(false);

      fireEvent.change(creatorPicker(2), { target: { value: "CREATOR003" } });

      expect(postedCredits()).toEqual([
        { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 3000 },
        { creatorId: "CREATOR003", roleId: "ROLE002", shareBps: 0 },
      ]);

      fireEvent.click(screen.getByRole("button", { name: "Remove author 2" }));

      expect(postedCredits()).toEqual([
        { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 3000 },
      ]);
    });

    it("adds a credit at a share of 0", () => {
      renderLocked(paidAndUnpaid);

      fireEvent.click(screen.getByRole("button", { name: "Add author" }));
      fireEvent.change(creatorPicker(3), { target: { value: "CREATOR003" } });

      expect(shareInput(3).value).toBe("0");
      expect(shareInput(3).readOnly).toBe(true);
      expect(postedCredits().at(-1)).toEqual({
        creatorId: "CREATOR003",
        roleId: "ROLE001",
        shareBps: 0,
      });
    });
  });

  // A list that failed to load arrives empty, and every role a credit holds
  // would then be one the editor cannot offer: resolved against nothing, each
  // row would lose its role and drop out of the save.
  describe("with the role list unreadable", () => {
    const stored = [
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 3000 },
      { creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 1500 },
      // Written before roles existed, so it states none.
      { creatorId: "CREATOR003", roleId: "", shareBps: 0 },
    ];

    const renderUnreadable = (onSavableChange = vi.fn()) =>
      render(stored, onSavableChange, { creatorRolesUnavailable: true });

    it("posts the credits it was opened with unchanged", () => {
      renderUnreadable();

      expect(postedCredits()).toEqual(stored);
    });

    it("leaves every credit as it stands", () => {
      const onSavableChange = vi.fn();
      renderUnreadable(onSavableChange);

      for (const position of [1, 2, 3]) {
        expect(creatorPicker(position).disabled).toBe(true);
        expect(rolePicker(position).disabled).toBe(true);
        expect(shareInput(position).readOnly).toBe(true);
        expect(
          screen.getByRole<HTMLButtonElement>("button", {
            name: `Remove author ${position}`,
          }).disabled
        ).toBe(true);
        expect(
          screen.getByRole<HTMLButtonElement>("button", {
            name: `Reorder author ${position}`,
          }).disabled
        ).toBe(true);
      }

      expect(screen.queryByRole("button", { name: "Add author" })).toBeNull();
      expect(onSavableChange).not.toHaveBeenCalled();
    });

    // The list being empty says nothing about the tenant when it could not be
    // read, and no author has been given every role.
    it("does not say the tenant has no roles or that an author holds them all", () => {
      renderUnreadable();

      expect(
        screen.queryByText(/^This tenant has no author roles\./u)
      ).toBeNull();
      expect(
        screen.queryByText("This author is already credited in every role.")
      ).toBeNull();
    });
  });

  describe("with the author list unreadable", () => {
    const stored = [
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 0 },
      { creatorId: "CREATOR002", roleId: "ROLE002", shareBps: 0 },
    ];

    it("posts the credits it was opened with unchanged", () => {
      render(stored, vi.fn(), { creatorsUnavailable: true });

      expect(postedCredits()).toEqual(stored);
    });

    it("does not say the tenant has no authors", () => {
      render(stored, vi.fn(), { creatorsUnavailable: true });

      expect(
        screen.queryByText("No authors are available. Create an author first.")
      ).toBeNull();
    });
  });
});
