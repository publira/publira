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
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminPageTestProvider } from "#components/admin-page-test-provider";
import type { TenantBrandingImageKind } from "#lib/tenant-branding-image";

import { TenantBrandingImageForm } from "./tenant-branding-image-form";

const { save } = vi.hoisted(() => {
  const calls: FormData[] = [];

  return {
    save: { calls, current: Promise.withResolvers<ActionForm.State>() },
  };
});

vi.mock("../_lib/actions", () => ({
  updateTenantBrandingImageAction: (
    _state: ActionForm.State,
    data: FormData
  ) => {
    save.calls.push(data);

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

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

/** The copy each card shows, and the size a 1920x1280 master is laid out at. */
const cards: {
  current: string;
  file: string;
  kind: TenantBrandingImageKind;
  size: { height: string; width: string };
  submit: string;
  unset: string;
}[] = [
  {
    current: "Current logo",
    file: "Logo image",
    kind: "logo",
    size: { height: "1280", width: "1920" },
    submit: "Save the logo",
    unset: "No logo is set.",
  },
  {
    current: "Current icon",
    file: "Icon image",
    kind: "icon",
    size: { height: "1280", width: "1920" },
    submit: "Save the icon",
    unset: "No icon is set.",
  },
  {
    current: "Current sign-in image",
    file: "Sign-in image file",
    kind: "sign_in_image",
    // Drawn 160px tall, which keeps the master's 3:2.
    size: { height: "160", width: "240" },
    submit: "Save the sign-in image",
    unset: "No sign-in image is set.",
  },
];

const storedImage = {
  updatedAt: "2026-08-19T00:00:00Z",
  variants: [
    {
      contentType: "image/png",
      fileSizeBytes: 1024n,
      height: 1280,
      label: "original",
      url: "/images/tenants/stored-1",
      variantType: "original",
      width: 1920,
    },
  ],
};

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
  save.calls = [];
});

describe.each(cards)(
  "TenantBrandingImageForm for $kind",
  ({ current, file: fileLabel, kind, size, submit, unset }) => {
    const renderForm = async (image: typeof storedImage | null) =>
      render(
        await TenantBrandingImageForm({ image, kind, tenantId: "TENANT001" }),
        { wrapper: AdminPageTestProvider }
      );

    it("previews the saved image and offers to remove it", async () => {
      await renderForm(storedImage);

      const preview = screen.getByAltText<HTMLImageElement>(current);

      expect(preview.src).toContain("stored-1");
      expect(preview.getAttribute("height")).toBe(size.height);
      expect(preview.getAttribute("width")).toBe(size.width);
      expect(screen.getByRole("button", { name: "Delete" })).toBeDefined();
    });

    it("shows neither the preview nor the remove action when nothing is set", async () => {
      await renderForm(null);

      expect(screen.queryByAltText(current)).toBeNull();
      expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
      expect(screen.getByText(unset)).toBeDefined();
    });

    it("posts the upload with the upload intent", async () => {
      await renderForm(null);

      fireEvent.click(screen.getByRole("button", { name: submit }));

      await waitFor(() => {
        expect(save.calls).toHaveLength(1);
      });
      expect(save.calls[0]?.get("intent")).toBe("upload");
      expect(save.calls[0]?.get("kind")).toBe(kind);
      expect(save.calls[0]?.get("tenant_id")).toBe("TENANT001");
      expect(save.calls[0]?.has("image")).toBe(true);
    });

    it("posts the removal with the delete intent once it is confirmed, and reports it", async () => {
      await renderForm(storedImage);

      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      const dialog = await screen.findByRole("alertdialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

      await waitFor(() => {
        expect(save.calls).toHaveLength(1);
      });
      expect(save.calls[0]?.get("intent")).toBe("delete");
      expect(save.calls[0]?.get("kind")).toBe(kind);
      expect(save.calls[0]?.get("tenant_id")).toBe("TENANT001");

      save.current.resolve({ message: "The image was deleted.", ok: true });
      expect(await screen.findByText("The image was deleted.")).toBeDefined();
    });

    it("shows why the save was refused", async () => {
      await renderForm(null);

      fireEvent.click(screen.getByRole("button", { name: submit }));
      save.current.resolve({ message: "Could not save the image.", ok: false });

      expect(
        await screen.findByText("Could not save the image.")
      ).toBeDefined();
    });

    // The Action carries the file picked when the form was submitted, and React
    // resets the form once it settles, so a file picked while it is in flight
    // would be neither saved nor kept.
    it("closes the file field while the save is in flight", async () => {
      await renderForm(null);

      const file = screen.getByLabelText<HTMLInputElement>(fileLabel);

      expect(file.matches(":disabled")).toBe(false);

      fireEvent.click(screen.getByRole("button", { name: submit }));

      await waitFor(() => {
        expect(file.matches(":disabled")).toBe(true);
      });
    });
  }
);
