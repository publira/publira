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

import { UnlinkCreatorAccountButton } from "./unlink-creator-account-button";

const unlink =
  vi.fn<
    (
      previousState: ActionForm.State,
      formData: FormData
    ) => Promise<ActionForm.State>
  >();

vi.mock("../../_lib/actions", () => ({
  unlinkCreatorAccountAction: (
    previousState: ActionForm.State,
    formData: FormData
  ) => unlink(previousState, formData),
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

afterEach(() => {
  cleanup();
  unlink.mockReset();
});

describe("UnlinkCreatorAccountButton", () => {
  it("cannot be reopened or confirmed again while the unlinking is in flight", async () => {
    // React entangles pending async actions across roots, so the unlinking is
    // settled before the test ends rather than left running into the next.
    const { promise, resolve } = Promise.withResolvers<ActionForm.State>();
    unlink.mockReturnValue(promise);

    render(
      <AdminPageTestProvider>
        <UnlinkCreatorAccountButton
          creatorId="01920000-0000-7000-8000-000000000002"
          creatorPublicId="CREATOR001"
          name="Ada Lovelace"
          readerId="01920000-0000-7000-8000-000000000001"
          tenantId="TENANT001"
        />
      </AdminPageTestProvider>
    );
    const trigger = screen.getByRole("button", { name: "Unlink" });

    fireEvent.click(trigger);
    const dialog = within(await screen.findByRole("alertdialog"));
    const confirm = dialog.getByRole("button", { name: "Unlink" });
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(trigger.matches(":disabled")).toBe(true);
    });
    expect(confirm.matches(":disabled")).toBe(true);
    fireEvent.click(trigger);
    fireEvent.click(confirm);
    expect(unlink).toHaveBeenCalledTimes(1);

    await act(() => {
      resolve({ message: "Could not unlink.", ok: false });
    });
    expect(trigger.matches(":disabled")).toBe(false);
  });
});
