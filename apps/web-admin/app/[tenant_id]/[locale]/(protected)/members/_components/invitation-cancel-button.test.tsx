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
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminPageTestProvider } from "#components/admin-page-test-provider";
import { expectConfirmedSubmission } from "#components/confirm-button.testing";
import type { ConfirmedAction } from "#components/confirm-button.testing";

import { InvitationCancelButton } from "./invitation-cancel-button";

const cancel = vi.fn<ConfirmedAction>();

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

const renderButton = async () => {
  await act(() => {
    render(
      <InvitationCancelButton
        email="invitee@example.com"
        invitationId="INVITATION001"
        tenantId="TENANT001"
      />,
      { wrapper: AdminPageTestProvider }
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
  it("cancels the invitation the row stands for only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: cancel,
      confirm: "Cancel invitation",
      sends: {
        invitation_id: "INVITATION001",
        tenant_id: "TENANT001",
      },
      title: "Cancel this invitation?",
      trigger: "Cancel invitation",
      ui: (
        <InvitationCancelButton
          email="invitee@example.com"
          invitationId="INVITATION001"
          tenantId="TENANT001"
        />
      ),
    });
  });

  it("names the address whose link stops working", async () => {
    await renderButton();
    const dialog = await openConfirmation();

    expect(
      dialog.getByText(
        "The link mailed to invitee@example.com stops working and can no longer be accepted."
      )
    ).toBeDefined();
  });
});
