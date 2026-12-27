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

import { MemberRemoveButton } from "./member-remove-button";

const remove = vi.fn<ConfirmedAction>();

vi.mock("../_lib/actions", () => ({
  removeTenantMemberAction: (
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

const renderButton = async () => {
  await act(() => {
    render(
      <MemberRemoveButton
        name="Riley Editor"
        tenantId="TENANT001"
        userId="USER001"
      />,
      { wrapper: AdminPageTestProvider }
    );
  });
  await screen.findByRole("button", { name: "Remove" });
};

afterEach(() => {
  cleanup();
  remove.mockReset();
});

describe("MemberRemoveButton", () => {
  it("removes the member the row stands for only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: remove,
      confirm: "Remove",
      sends: {
        tenant_id: "TENANT001",
        user_id: "USER001",
      },
      title: "Remove this member?",
      trigger: "Remove",
      ui: (
        <MemberRemoveButton
          name="Riley Editor"
          tenantId="TENANT001"
          userId="USER001"
        />
      ),
    });
  });

  it("says what the member loses and what stays", async () => {
    await renderButton();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    const dialog = within(await screen.findByRole("alertdialog"));
    expect(
      dialog.getByText(
        "Riley Editor loses every role in this console. Their account stays as a reader of this tenant."
      )
    ).toBeDefined();
  });
});
