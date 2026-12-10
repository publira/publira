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
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { InvitationCancelButton } from "./invitation-cancel-button";

const cancel =
  vi.fn<
    (
      previousState: ActionForm.State,
      formData: FormData
    ) => Promise<ActionForm.State>
  >();

vi.mock("../_lib/actions", () => ({
  cancelTenantAdminInvitationAction: (
    previousState: ActionForm.State,
    formData: FormData
  ) => cancel(previousState, formData),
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

const Toasts = ({ children }: { children: ReactNode }) => (
  <Toast.Provider>
    {children}
    <Toast.Stack aria-label="Action results">
      <Toast.Close aria-label="Close" />
    </Toast.Stack>
  </Toast.Provider>
);

const renderButton = async () => {
  await act(() => {
    render(
      <InvitationCancelButton
        email="invitee@example.com"
        invitationId="INVITATION001"
        tenantId="TENANT001"
      />,
      { wrapper: Toasts }
    );
  });
  await screen.findByRole("button", { name: "Cancel invitation" });
};

const openConfirmation = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Cancel invitation" }));

  return within(await screen.findByRole("alertdialog"));
};

afterEach(() => {
  cleanup();
  cancel.mockReset();
});

describe("InvitationCancelButton", () => {
  it("names the address whose link stops working", async () => {
    await renderButton();
    const dialog = await openConfirmation();

    expect(
      dialog.getByText(
        "The link mailed to invitee@example.com stops working and can no longer be accepted."
      )
    ).toBeDefined();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("leaves the invitation alone when the confirmation is dismissed", async () => {
    await renderButton();
    const dialog = await openConfirmation();

    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));

    expect(cancel).not.toHaveBeenCalled();
  });

  it("posts the invitation and shows a refusal", async () => {
    cancel.mockResolvedValue({
      message: "This invitation can no longer be canceled.",
      ok: false,
    });

    await renderButton();
    const dialog = await openConfirmation();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel invitation" }));

    await waitFor(() => {
      expect(cancel).toHaveBeenCalledTimes(1);
    });
    const [[, formData]] = cancel.mock.calls;
    expect(formData.get("invitation_id")).toBe("INVITATION001");
    expect(formData.get("tenant_id")).toBe("TENANT001");
    expect(
      await screen.findByText("This invitation can no longer be canceled.")
    ).toBeDefined();
  });
});
