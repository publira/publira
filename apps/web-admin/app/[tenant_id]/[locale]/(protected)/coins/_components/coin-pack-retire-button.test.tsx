// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import * as Toast from "@publira/ui-components/toast";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CoinPackRetireButton } from "./coin-pack-retire-button";

const retire =
  vi.fn<
    (
      previousState: ActionForm.State,
      formData: FormData
    ) => Promise<ActionForm.State>
  >();

// The Action is `"use server"`, so the module it lives in cannot be evaluated
// here at all.
vi.mock("../_lib/actions", () => ({
  retireCoinPackAction: (previousState: ActionForm.State, formData: FormData) =>
    retire(previousState, formData),
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

const confirmRetire = async () => {
  await act(() => {
    render(
      <Toast.Provider>
        <CoinPackRetireButton
          coinName="Coins"
          id="PACK001"
          tenantId="TENANT001"
          title="100 Coins"
        />
        <Toast.Viewport />
        <Toast.Stack aria-label="Action results">
          <Toast.Close aria-label="Close" />
        </Toast.Stack>
      </Toast.Provider>
    );
  });
  fireEvent.click(await screen.findByRole("button", { name: "Retire" }));

  const dialog = within(await screen.findByRole("alertdialog"));
  fireEvent.click(await dialog.findByRole("button", { name: "Retire pack" }));

  await waitFor(() => {
    expect(retire).toHaveBeenCalledTimes(1);
  });
};

afterEach(() => {
  cleanup();
  retire.mockReset();
});

describe("CoinPackRetireButton", () => {
  it("posts the pack the row stands for", async () => {
    retire.mockResolvedValue({ message: "", ok: true });

    await confirmRetire();

    const [[, formData]] = retire.mock.calls;
    expect(formData.get("coin_pack_id")).toBe("PACK001");
    expect(formData.get("tenant_id")).toBe("TENANT001");
  });

  // The row leaves the list with the button in it, so the toast is the only
  // place the result can still be read.
  it("raises the success message as a toast", async () => {
    retire.mockResolvedValue({
      message: "The pack was retired.",
      ok: true,
    });

    await confirmRetire();

    expect(await screen.findByText("The pack was retired.")).toBeDefined();
  });
});
