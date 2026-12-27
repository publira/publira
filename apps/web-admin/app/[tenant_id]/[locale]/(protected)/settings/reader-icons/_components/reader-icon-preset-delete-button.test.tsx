// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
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

import { AdminPageTestProvider } from "#components/admin-page-test-provider";
import { expectConfirmedSubmission } from "#components/confirm-button.testing";
import type { ConfirmedAction } from "#components/confirm-button.testing";

import { ReaderIconPresetDeleteButton } from "./reader-icon-preset-delete-button";

const remove = vi.fn<ConfirmedAction>();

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
      <AdminPageTestProvider>
        <ReaderIconPresetDeleteButton
          position={2}
          presetId="PRESET001"
          tenantId="TENANT001"
        />
      </AdminPageTestProvider>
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
  it("deletes the preset the tile stands for only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: remove,
      confirm: "Delete",
      sends: {
        preset_id: "PRESET001",
        tenant_id: "TENANT001",
      },
      title: "Delete preset icon 2?",
      trigger: "Delete",
      ui: (
        <ReaderIconPresetDeleteButton
          position={2}
          presetId="PRESET001"
          tenantId="TENANT001"
        />
      ),
    });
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
