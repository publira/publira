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

import { CreatorRoleDeleteButton } from "./creator-role-delete-button";

const remove =
  vi.fn<
    (
      previousState: ActionForm.State,
      formData: FormData
    ) => Promise<ActionForm.State>
  >();

// The Action is `"use server"`, so the module it lives in cannot be evaluated
// here at all. What this control is responsible for is asking first, posting
// the role the row stands for, and reporting what comes back.
vi.mock("../_lib/actions", () => ({
  deleteCreatorRoleAction: (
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

const creatorRole = { id: "ROLE001", name: "Original Author" };

const renderButton = async () => {
  await act(() => {
    render(
      <Toast.Provider>
        <CreatorRoleDeleteButton
          id={creatorRole.id}
          name={creatorRole.name}
          tenantId="TENANT001"
        />
        <Toast.Viewport />
        <Toast.Stack aria-label="Action results">
          <Toast.Close aria-label="Close" />
        </Toast.Stack>
      </Toast.Provider>
    );
  });
  await screen.findByRole("button", { name: "Delete" });
};

/** Both the trigger and the confirmation read "Delete", so the dialog scopes. */
const openConfirmation = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));

  const dialog = within(await screen.findByRole("alertdialog"));
  await dialog.findByRole("button", { name: "Delete" });

  return dialog;
};

const confirmDelete = async () => {
  const dialog = await openConfirmation();
  fireEvent.click(dialog.getByRole("button", { name: "Delete" }));

  await waitFor(() => {
    expect(remove).toHaveBeenCalledTimes(1);
  });
};

afterEach(() => {
  cleanup();
});

describe("CreatorRoleDeleteButton", () => {
  it("asks before it removes the role", async () => {
    await renderButton();
    const dialog = await openConfirmation();

    expect(dialog.getByText("Delete this role?")).toBeDefined();
    expect(
      dialog.getByText(
        "Original Author is removed from the priority order. A role that a series or an episode is still credited in cannot be deleted."
      )
    ).toBeDefined();
    expect(remove).not.toHaveBeenCalled();
  });

  it("leaves the role alone when the confirmation is dismissed", async () => {
    await renderButton();
    const dialog = await openConfirmation();

    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));

    expect(remove).not.toHaveBeenCalled();
  });

  it("posts the role the row stands for", async () => {
    remove.mockResolvedValue({ message: "", ok: true });

    await renderButton();
    await confirmDelete();

    const [firstCall] = remove.mock.calls;
    const [, formData] = firstCall;

    expect(formData.get("creator_role_id")).toBe("ROLE001");
    expect(formData.get("tenant_id")).toBe("TENANT001");
  });

  // The refusal is the outcome the control exists to report: the credits that
  // still name this role are what the editor has to deal with first, and
  // nothing else on the page says so.
  it("shows the refusal when credits still name the role", async () => {
    remove.mockResolvedValue({
      message:
        "A series or an episode is still credited in this role. Re-credit them before deleting it.",
      ok: false,
    });

    await renderButton();
    await confirmDelete();

    expect(
      await screen.findByText(
        "A series or an episode is still credited in this role. Re-credit them before deleting it."
      )
    ).toBeDefined();
  });

  // A delete that went through takes its row with it, so the toast is the only
  // place the result can still be read.
  it("raises the success message as a toast", async () => {
    remove.mockResolvedValue({
      message: "Role deleted.",
      ok: true,
    });

    await renderButton();
    await confirmDelete();

    expect(await screen.findByText("Role deleted.")).toBeDefined();
  });
});
