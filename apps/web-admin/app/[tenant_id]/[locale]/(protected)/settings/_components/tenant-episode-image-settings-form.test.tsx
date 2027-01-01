// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminPageTestProvider } from "#components/admin-page-test-provider";

import { TenantEpisodeImageSettingsForm } from "./tenant-episode-image-settings-form";

/** The answer the mocked Action gives, and the form it was submitted. */
interface PendingSubmission {
  current: PromiseWithResolvers<ActionForm.State>;
  formData?: FormData;
}

const { save } = vi.hoisted(() => {
  const submission: PendingSubmission = {
    current: Promise.withResolvers<ActionForm.State>(),
  };

  return { save: submission };
});

vi.mock("../_lib/episode-image-settings-actions", () => ({
  updateTenantEpisodeImageSettingsAction: (
    _state: ActionForm.State,
    formData: FormData
  ) => {
    save.formData = formData;

    return save.current.promise;
  },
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

const SAVE = "Save the page delivery setting";

const renderCard = async (ui: ReactNode) => {
  render(ui, { wrapper: AdminPageTestProvider });
  await screen.findByRole("button", { name: SAVE });
};

const submitButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: SAVE });

const shuffledBox = () =>
  screen.getByRole("checkbox", {
    name: "Deliver episode pages as shuffled tiles",
  });

const OFF = { pagesShuffled: false, revision: 0n };
const ON = { pagesShuffled: true, revision: 3n };

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
  save.formData = undefined;
});

describe("TenantEpisodeImageSettingsForm", () => {
  it("says beside the box what it does not prevent and who it breaks pages for", async () => {
    await renderCard(
      <TenantEpisodeImageSettingsForm
        canEdit
        initialSettings={OFF}
        pageShufflingAvailable
        tenantId="TENANT001"
      />
    );

    expect(shuffledBox().ariaChecked).toBe("false");
    expect(screen.getByText(/does not prevent a screenshot/u)).toBeDefined();
    expect(
      screen.getByText(/too old to put the tiles together sees broken pages/u)
    ).toBeDefined();
    expect(screen.queryByText(/no image processing service/u)).toBeNull();
  });

  it("warns about older apps before turning it on, and posts it once confirmed", async () => {
    await renderCard(
      <TenantEpisodeImageSettingsForm
        canEdit
        initialSettings={OFF}
        pageShufflingAvailable
        tenantId="TENANT001"
      />
    );

    fireEvent.click(shuffledBox());
    fireEvent.click(submitButton());

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain(
      "sees broken pages until they update the app"
    );
    expect(save.formData).toBeUndefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Save and shuffle pages" })
    );

    await waitFor(() => {
      expect(save.formData?.get("pages_shuffled")).toBe("on");
    });
    expect(save.formData?.get("revision")).toBe("0");
    expect(save.formData?.get("tenant_id")).toBe("TENANT001");
  });

  it("turns it off without asking", async () => {
    await renderCard(
      <TenantEpisodeImageSettingsForm
        canEdit
        initialSettings={ON}
        pageShufflingAvailable
        tenantId="TENANT001"
      />
    );

    expect(shuffledBox().ariaChecked).toBe("true");
    fireEvent.click(shuffledBox());
    fireEvent.click(submitButton());

    await waitFor(() => {
      expect(save.formData).toBeDefined();
    });
    expect(save.formData?.has("pages_shuffled")).toBe(false);
    expect(save.formData?.get("revision")).toBe("3");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("cannot be turned on without the image processing service, and says why", async () => {
    await renderCard(
      <TenantEpisodeImageSettingsForm
        canEdit
        initialSettings={OFF}
        pageShufflingAvailable={false}
        tenantId="TENANT001"
      />
    );

    expect(shuffledBox().getAttribute("aria-disabled")).toBe("true");
    expect(submitButton().disabled).toBe(true);
    expect(
      screen.getByText(
        "Episode pages cannot be delivered as shuffled tiles, because the platform has no image processing service set up. Ask a platform operator to set it up."
      )
    ).toBeDefined();
  });

  it("can still be turned off once the image processing service is gone", async () => {
    await renderCard(
      <TenantEpisodeImageSettingsForm
        canEdit
        initialSettings={ON}
        pageShufflingAvailable={false}
        tenantId="TENANT001"
      />
    );

    expect(
      screen.getByText(/This is on, but pages are delivered whole/u)
    ).toBeDefined();

    fireEvent.click(shuffledBox());
    fireEvent.click(submitButton());

    await waitFor(() => {
      expect(save.formData).toBeDefined();
    });
    expect(save.formData?.has("pages_shuffled")).toBe(false);
  });

  it("stays read-only for someone who is not a tenant admin", async () => {
    await renderCard(
      <TenantEpisodeImageSettingsForm
        canEdit={false}
        initialSettings={ON}
        pageShufflingAvailable
        tenantId="TENANT001"
      />
    );

    expect(shuffledBox().getAttribute("aria-disabled")).toBe("true");
    expect(submitButton().disabled).toBe(true);
    expect(
      screen.getByText(
        "Only a tenant administrator can change this setting. You have read-only access."
      )
    ).toBeDefined();
  });

  // Saving without the stored choice would turn the setting off over a tenant
  // that has it on.
  it("blocks editing and shows the reason when the read fails", async () => {
    await renderCard(
      <TenantEpisodeImageSettingsForm
        canEdit
        loadErrorMessage="Could not load the page delivery setting."
        tenantId="TENANT001"
      />
    );

    expect(shuffledBox().getAttribute("aria-disabled")).toBe("true");
    expect(submitButton().disabled).toBe(true);
    expect(
      screen.getByText(/Saving now would overwrite the stored setting/u)
    ).toBeDefined();
  });
});
