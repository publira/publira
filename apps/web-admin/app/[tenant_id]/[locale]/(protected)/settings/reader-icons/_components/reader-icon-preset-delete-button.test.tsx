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

import { ReaderIconPresetDeleteButton } from "./reader-icon-preset-delete-button";

const remove =
  vi.fn<
    (
      previousState: ActionForm.State,
      formData: FormData
    ) => Promise<ActionForm.State>
  >();

// The Action is `"use server"`, so the module it lives in cannot be evaluated
// here at all.
vi.mock("../_lib/actions", () => ({
  deleteReaderIconPresetAction: (
    previousState: ActionForm.State,
    formData: FormData
  ) => remove(previousState, formData),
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

/** Both the trigger and the confirmation read "Delete", so the dialog scopes. */
const confirmDelete = async () => {
  await act(() => {
    render(
      <Toast.Provider>
        <ReaderIconPresetDeleteButton
          position={2}
          presetId="PRESET001"
          tenantId="TENANT001"
        />
        <Toast.Viewport />
        <Toast.Stack aria-label="Action results">
          <Toast.Close aria-label="Close" />
        </Toast.Stack>
      </Toast.Provider>
    );
  });
  fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

  const dialog = within(await screen.findByRole("alertdialog"));
  fireEvent.click(await dialog.findByRole("button", { name: "Delete" }));

  await waitFor(() => {
    expect(remove).toHaveBeenCalledTimes(1);
  });
};

afterEach(() => {
  cleanup();
  remove.mockReset();
});

describe("ReaderIconPresetDeleteButton", () => {
  it("posts the preset the tile stands for", async () => {
    remove.mockResolvedValue({ message: "", ok: true });

    await confirmDelete();

    const [[, formData]] = remove.mock.calls;
    expect(formData.get("preset_id")).toBe("PRESET001");
    expect(formData.get("tenant_id")).toBe("TENANT001");
  });

  // The tile leaves the gallery with the button in it, so the toast is the
  // only place the result can still be read.
  it("raises the success message as a toast", async () => {
    remove.mockResolvedValue({
      message: "The preset icon was deleted.",
      ok: true,
    });

    await confirmDelete();

    expect(
      await screen.findByText("The preset icon was deleted.")
    ).toBeDefined();
  });
});
