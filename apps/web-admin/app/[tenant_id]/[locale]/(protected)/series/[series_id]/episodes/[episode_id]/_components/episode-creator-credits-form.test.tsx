// @vitest-environment jsdom

import { CreatorCreditSource } from "@publira/api-client/admin/types";
import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import type {
  EpisodeCreatorCredit,
  EpisodeEditActionState,
} from "../episode-edit-types";
import { EpisodeCreatorCreditsForm } from "./episode-creator-credits-form";

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("@publira/ui-components/combobox", () => ({
  Empty: () => null,
  Input: () => null,
  Items: () => null,
  Popup: () => null,
  Root: ({
    disabled,
    id,
    items,
    onValueChange,
    value,
  }: {
    disabled?: boolean;
    id?: string;
    items: { label: string; value: string }[];
    onValueChange: (value: string) => void;
    value: string;
  }) => (
    <select
      disabled={disabled}
      id={id}
      onChange={(event) => onValueChange(event.target.value)}
      value={value}
    >
      <option value="">-</option>
      {items.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  ),
}));

const target = {
  episodeId: "EP001-ID",
  episodePublicId: "EP001",
  seriesPublicId: "SERIES001",
  tenantId: "TENANT001",
};

const guestCredit: EpisodeCreatorCredit = {
  creatorId: "CREATOR001",
  roleId: "ROLE001",
  shareBps: 0,
  source: CreatorCreditSource.EPISODE,
};

const teamCredits: EpisodeCreatorCredit[] = [
  {
    creatorId: "CREATOR001",
    roleId: "ROLE001",
    shareBps: 0,
    source: CreatorCreditSource.SERIES,
  },
  {
    creatorId: "CREATOR002",
    roleId: "ROLE001",
    shareBps: 0,
    source: CreatorCreditSource.SERIES,
  },
];

const creatorRoles = [{ id: "ROLE001", name: "Artist" }];

const creators = [
  { id: "CREATOR001", name: "Guest" },
  { id: "CREATOR002", name: "Colorist" },
];

const creditsForm = (
  initialCredits: EpisodeCreatorCredit[] = [guestCredit],
  action: () => Promise<EpisodeEditActionState> = () => Promise.resolve(null),
  {
    sharesLocked = false,
    ...lists
  }: Partial<
    Pick<
      ComponentProps<typeof EpisodeCreatorCreditsForm>,
      | "creatorRoles"
      | "creatorRolesErrorMessage"
      | "creators"
      | "creatorsErrorMessage"
      | "sharesLocked"
    >
  > = {}
) => (
  <EpisodeCreatorCreditsForm
    action={action}
    creatorRoles={creatorRoles}
    creators={creators}
    initialCredits={initialCredits}
    sharesLocked={sharesLocked}
    target={target}
    {...lists}
  />
);

const renderForm = (...args: Parameters<typeof creditsForm>) =>
  render(creditsForm(...args), {
    wrapper: ({ children }) => (
      <AdminLocaleTestProvider locale="en">{children}</AdminLocaleTestProvider>
    ),
  });

const postedCredits = () =>
  // SAFETY: the form writes the field as the JSON of its credit rows.
  JSON.parse(
    document.querySelector<HTMLInputElement>('input[name="creator_credits"]')
      ?.value ?? "[]"
  ) as { creatorId: string; roleId: string; shareBps: number }[];

const typeShare = (position: number, value: string) => {
  fireEvent.change(
    screen.getByRole("textbox", { name: `Share of author ${position}` }),
    { target: { value } }
  );
};

const shareBox = (position: number) =>
  screen.getByRole<HTMLInputElement>("textbox", {
    name: `Share of author ${position}`,
  });

const removeButton = (position: number) =>
  screen.getByRole<HTMLButtonElement>("button", {
    name: `Remove author ${position}`,
  });

const saveButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Save authors" });

const save = { current: Promise.withResolvers<EpisodeEditActionState>() };

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<EpisodeEditActionState>();
});

// A control its `<fieldset>` closes keeps `disabled` false and matches
// `:disabled` instead.
const submittedControls = () => [
  ...screen.getAllByRole("combobox"),
  screen.getByRole("textbox", { name: "Share of author 1" }),
  screen.getByRole("button", { name: "Remove author 1" }),
  screen.getByRole("button", { name: "Add author" }),
];

describe("EpisodeCreatorCreditsForm", () => {
  it("marks credits added on this episode", () => {
    renderForm();
    expect(screen.getByText("Episode only")).toBeDefined();
    expect(
      document.querySelector<HTMLInputElement>('input[name="series_public_id"]')
        ?.value
    ).toBe("SERIES001");
  });
  it("adds a row without adding an incomplete credit to the replacement list", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Add author" }));
    expect(postedCredits()).toHaveLength(1);
  });
  it("removes a credit from the replacement list", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Remove author 1" }));
    expect(postedCredits()).toEqual([]);
  });
  it("shows the publisher's remainder and saves the shares in basis points", () => {
    renderForm(teamCredits);
    typeShare(1, "30");
    typeShare(2, "20");
    expect(screen.getByText("Authors 50% · Publisher 50%")).toBeDefined();
    expect(postedCredits().map((credit) => credit.shareBps)).toEqual([
      3000, 2000,
    ]);
    expect(saveButton().disabled).toBe(false);
  });
  it("blocks the save and names the sum when the shares pass 100%", () => {
    renderForm(teamCredits);
    typeShare(1, "60");
    typeShare(2, "50");
    expect(
      screen.getByText(
        "The shares add up to 110%, 10% over 100%. Lower them to save."
      )
    ).toBeDefined();
    expect(saveButton().disabled).toBe(true);
  });
  it("opens a stored share as a percentage and keeps it when untouched", () => {
    renderForm([{ ...guestCredit, shareBps: 3333 }]);
    expect(
      screen.getByRole<HTMLInputElement>("textbox", {
        name: "Share of author 1",
      }).value
    ).toBe("33.33");
    expect(postedCredits()[0]?.shareBps).toBe(3333);
  });
  // The Action carries the credits the form held when it was submitted, so a
  // change made while it is in flight would sit in the list unsaved.
  it("closes the credits while the save is in flight", async () => {
    renderForm([guestCredit], () => save.current.promise);

    for (const control of submittedControls()) {
      expect(control.matches(":disabled")).toBe(false);
    }

    fireEvent.click(saveButton());

    await waitFor(() => {
      for (const control of submittedControls()) {
        expect(control.matches(":disabled")).toBe(true);
      }
    });
  });

  it.each([
    {
      list: "author",
      lists: { creators: [], creatorsErrorMessage: "Could not load authors." },
      message: "Could not load authors.",
    },
    {
      list: "role",
      lists: {
        creatorRoles: [],
        creatorRolesErrorMessage: "Could not load author roles.",
      },
      message: "Could not load author roles.",
    },
  ])(
    "says the $list list could not be loaded and closes the credits and the save",
    ({ lists, message }) => {
      const action = vi.fn(() => Promise.resolve(null));
      renderForm([guestCredit], action, lists);

      expect(screen.getByText(message)).toBeDefined();

      for (const control of submittedControls()) {
        expect(control.matches(":disabled")).toBe(true);
      }

      expect(saveButton().disabled).toBe(true);

      fireEvent.click(saveButton());

      expect(action).not.toHaveBeenCalled();
    }
  );

  it("opens the save again once a refresh reads the list", () => {
    const { rerender } = renderForm(undefined, undefined, {
      creators: [],
      creatorsErrorMessage: "Could not load authors.",
    });

    rerender(creditsForm());

    expect(screen.queryByText("Could not load authors.")).toBeNull();
    expect(saveButton().disabled).toBe(false);
  });

  describe("with the shares locked, as an editor sees it", () => {
    const paidAndUnpaid: EpisodeCreatorCredit[] = [
      {
        creatorId: "CREATOR001",
        roleId: "ROLE001",
        shareBps: 2500,
        source: CreatorCreditSource.SERIES,
      },
      {
        creatorId: "CREATOR002",
        roleId: "ROLE001",
        shareBps: 0,
        source: CreatorCreditSource.SERIES,
      },
    ];

    const renderLocked = () =>
      renderForm(paidAndUnpaid, () => Promise.resolve(null), {
        sharesLocked: true,
      });

    it("shows each share without letting it be typed over", () => {
      renderLocked();

      expect(shareBox(1).value).toBe("25");
      expect(shareBox(1).readOnly).toBe(true);
      expect(shareBox(2).readOnly).toBe(true);
      expect(
        screen.getByText(/^Only a tenant admin can change a share\./u)
      ).toBeDefined();
    });

    it("keeps a paid credit as it is and lets an unpaid one go", () => {
      renderLocked();

      const [paidCreator, paidRole, unpaidCreator] =
        screen.getAllByRole<HTMLSelectElement>("combobox");

      expect(paidCreator?.disabled).toBe(true);
      expect(paidRole?.disabled).toBe(true);
      expect(removeButton(1).disabled).toBe(true);
      expect(unpaidCreator?.disabled).toBe(false);

      fireEvent.click(removeButton(2));

      expect(postedCredits()).toEqual([
        { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 2500 },
      ]);
    });

    it("adds a credit at a share of 0", () => {
      renderLocked();

      fireEvent.click(removeButton(2));
      fireEvent.click(screen.getByRole("button", { name: "Add author" }));

      const added = screen.getAllByRole<HTMLSelectElement>("combobox").at(2);

      if (!added) {
        throw new Error("the added row has no author picker");
      }

      fireEvent.change(added, { target: { value: "CREATOR002" } });

      expect(shareBox(2).value).toBe("0");
      expect(shareBox(2).readOnly).toBe(true);
      expect(postedCredits()).toEqual([
        { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 2500 },
        { creatorId: "CREATOR002", roleId: "ROLE001", shareBps: 0 },
      ]);
    });
  });
});
