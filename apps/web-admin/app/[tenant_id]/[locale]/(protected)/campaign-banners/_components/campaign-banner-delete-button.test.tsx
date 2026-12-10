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

import { CampaignBannerDeleteButton } from "./campaign-banner-delete-button";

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
  deleteCampaignBannerAction: (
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
const openConfirmation = async (altText: string) => {
  await act(() => {
    render(
      <Toast.Provider>
        <CampaignBannerDeleteButton
          altText={altText}
          id="018f0e6a-6000-7000-8000-000000000001"
          linkUrl="https://example.com/sale"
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

  return within(await screen.findByRole("alertdialog"));
};

afterEach(() => {
  cleanup();
  remove.mockReset();
});

describe("CampaignBannerDeleteButton", () => {
  it("names the banner by the words in its image", async () => {
    const dialog = await openConfirmation("Summer sale, up to 50% off");

    expect(
      dialog.getByText(
        "The banner “Summer sale, up to 50% off” and its image are removed, and the site stops showing it at once."
      )
    ).toBeDefined();
  });

  it("names a banner nobody has described by where it links", async () => {
    const dialog = await openConfirmation("");

    expect(
      dialog.getByText(
        "The banner linking to https://example.com/sale and its image are removed, and the site stops showing it at once."
      )
    ).toBeDefined();
  });

  // The row leaves the list with the button in it, so the toast is the only
  // place the result can still be read.
  it("raises the success message as a toast", async () => {
    remove.mockResolvedValue({ message: "Campaign banner deleted.", ok: true });

    const dialog = await openConfirmation("Summer sale, up to 50% off");
    fireEvent.click(dialog.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(remove).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("Campaign banner deleted.")).toBeDefined();
  });
});
