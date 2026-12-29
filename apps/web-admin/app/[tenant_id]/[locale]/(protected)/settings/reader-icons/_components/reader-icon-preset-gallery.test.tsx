// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminPageTestProvider } from "#components/admin-page-test-provider";
import type { ReaderIconPresetItem } from "#lib/reader-icon-settings";

import { ReaderIconPresetGallery } from "./reader-icon-preset-gallery";

// Each row's delete raises its result as a toast, so the rows need the
// toast manager above them.
const render = (ui: ReactNode) =>
  renderBase(ui, { wrapper: AdminPageTestProvider });

/** The answer the mocked Action gives, and the form it was submitted. */
interface PendingSubmission {
  current: PromiseWithResolvers<ActionForm.State>;
  formData?: FormData;
}

const { remove, upload } = vi.hoisted(() => {
  const submission: PendingSubmission = {
    current: Promise.withResolvers<ActionForm.State>(),
  };

  return {
    remove: submission,
    upload: vi.fn<
      (state: ActionForm.State, formData: FormData) => Promise<ActionForm.State>
    >(() => Promise.resolve(null)),
  };
});

vi.mock("../_lib/actions", () => ({
  deleteReaderIconPresetAction: (
    _state: ActionForm.State,
    formData: FormData
  ) => {
    remove.formData = formData;

    return remove.current.promise;
  },
  uploadReaderIconPresetAction: upload,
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

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

const preset = (id: string): ReaderIconPresetItem => ({
  id,
  variants: [
    {
      contentType: "image/webp",
      fileSizeBytes: 2048n,
      height: 256,
      label: "original",
      url: `/images/reader-icon-presets/${id}`,
      width: 256,
    },
  ],
});

const uploadButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Add the icon" });

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  remove.current.resolve(null);
  remove.current = Promise.withResolvers<ActionForm.State>();
  remove.formData = undefined;
});

describe("ReaderIconPresetGallery", () => {
  it("shows each preset with the size of its stored rendition", async () => {
    render(
      await ReaderIconPresetGallery({
        canEdit: true,
        presets: [preset("p1"), preset("p2")],
        tenantId: "T1",
      })
    );

    expect(
      decodeURIComponent(
        screen
          .getByRole("img", { name: "Preset icon 1" })
          .getAttribute("src") ?? ""
      )
    ).toContain("/images/reader-icon-presets/p1");
    expect(screen.getByRole("img", { name: "Preset icon 2" })).toBeDefined();
    expect(await screen.findAllByText("256 × 256 px")).toHaveLength(2);
    expect(uploadButton().disabled).toBe(false);
  });

  it("warns that readers who chose a preset lose it before deleting it", async () => {
    render(
      await ReaderIconPresetGallery({
        canEdit: true,
        presets: [preset("0199e3a4-5b6c-7d8e-9f01-23456789abcd")],
        tenantId: "T1",
      })
    );

    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Delete preset icon 1?");
    expect(dialog.textContent).toContain(
      "Readers who chose this icon are left without one"
    );
    expect(remove.formData).toBeUndefined();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(remove.formData?.get("preset_id")).toBe(
        "0199e3a4-5b6c-7d8e-9f01-23456789abcd"
      );
    });
    expect(remove.formData?.get("tenant_id")).toBe("T1");
  });

  it("says the set is empty and readers have nothing to pick", async () => {
    render(
      await ReaderIconPresetGallery({
        canEdit: true,
        presets: [],
        tenantId: "T1",
      })
    );

    expect(await screen.findByText("No preset icons yet")).toBeDefined();
  });

  it("posts the image under the field its Action reads", async () => {
    render(
      await ReaderIconPresetGallery({
        canEdit: true,
        presets: [],
        tenantId: "T1",
      })
    );

    fireEvent.click(uploadButton());

    await waitFor(() => {
      expect(upload).toHaveBeenCalledOnce();
    });
    const [[, formData]] = upload.mock.calls;

    expect(formData.get("tenant_id")).toBe("T1");
    // jsdom posts an empty file whichever one was chosen, so the name it is
    // posted under is all there is to check.
    expect(formData.get("icon")).toBeInstanceOf(File);
  });

  it("stops offering the upload once the tenant holds 50 presets", async () => {
    render(
      await ReaderIconPresetGallery({
        canEdit: true,
        presets: Array.from({ length: 50 }, (_, index) => preset(`p${index}`)),
        tenantId: "T1",
      })
    );

    expect(uploadButton().disabled).toBe(true);
    expect(
      await screen.findByText(
        "This tenant has 50 preset icons, the most it can hold. Delete one to add another."
      )
    ).toBeDefined();
  });

  it("keeps the upload open when the list could not be read", async () => {
    render(
      await ReaderIconPresetGallery({
        canEdit: true,
        listErrorMessage: "Could not load the preset icons.",
        presets: [],
        tenantId: "T1",
      })
    );

    expect(
      await screen.findByText("Could not show the preset icons")
    ).toBeDefined();
    expect(screen.queryByText("No preset icons yet")).toBeNull();
    expect(uploadButton().disabled).toBe(false);
  });

  it("offers neither the upload nor a delete to someone who is not a tenant admin", async () => {
    render(
      await ReaderIconPresetGallery({
        canEdit: false,
        presets: [preset("p1")],
        tenantId: "T1",
      })
    );

    expect(uploadButton().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });
});
