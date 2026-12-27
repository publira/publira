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
import type { VolumeItem } from "#lib/volume";

import { VolumeSaleForm } from "./volume-sale-form";

const publish =
  vi.fn<
    (
      previousState: ActionForm.State,
      formData: FormData
    ) => Promise<ActionForm.State>
  >();

// The Action is `"use server"`, so its module cannot be evaluated here. What
// the form owns is when it asks first, and what it posts.
vi.mock("../../_lib/actions", () => ({
  publishVolumeAction: (previousState: ActionForm.State, formData: FormData) =>
    publish(previousState, formData),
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

const volume: VolumeItem = {
  bookstoreLinks: [],
  coverImageUpdatedAt: "",
  coverImageVariants: [],
  episodeIds: ["EPISODE001"],
  id: "VOLUME001",
  price: 500,
  publicId: "VolumePublic",
  published: false,
  publishedAt: "",
  title: "Volume 1",
};

const renderForm = async (overrides: Partial<VolumeItem> = {}) => {
  await act(() => {
    render(
      <AdminPageTestProvider>
        <VolumeSaleForm
          seriesId="SERIES001"
          tenantId="TENANT001"
          volume={{ ...volume, ...overrides }}
        />
      </AdminPageTestProvider>
    );
  });
};

const press = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
};

const postedForm = async (): Promise<FormData> => {
  await waitFor(() => {
    expect(publish).toHaveBeenCalledTimes(1);
  });

  return publish.mock.calls[0][1];
};

afterEach(() => {
  cleanup();
  publish.mockReset();
});

describe("VolumeSaleForm", () => {
  it("names the lock on the episodes before a first sale, and sends nothing until confirmed", async () => {
    publish.mockResolvedValue(null);

    await renderForm();
    press("Put on sale");

    const dialog = within(await screen.findByRole("alertdialog"));
    expect(
      dialog.getByText(
        "Once a volume has been on sale, its episodes can be added to and reordered, but not taken out, even after it is taken off sale."
      )
    ).toBeDefined();
    expect(publish).not.toHaveBeenCalled();

    fireEvent.click(dialog.getByRole("button", { name: "Put on sale" }));

    const formData = await postedForm();
    expect(formData.get("published")).toBe("1");
    expect(formData.get("volume_id")).toBe("VOLUME001");
  });

  it("leaves the volume off sale when the confirmation is dismissed", async () => {
    await renderForm();
    press("Put on sale");

    const dialog = within(await screen.findByRole("alertdialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(publish).not.toHaveBeenCalled();
  });

  it("puts a volume that has been on sale back on sale without asking", async () => {
    publish.mockResolvedValue(null);

    await renderForm({ publishedAt: "2026-01-01T00:00:00Z" });
    press("Put on sale");

    const formData = await postedForm();
    expect(formData.get("published")).toBe("1");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("takes a volume off sale without asking", async () => {
    publish.mockResolvedValue(null);

    await renderForm({ published: true, publishedAt: "2026-01-01T00:00:00Z" });
    press("Take off sale");

    const formData = await postedForm();
    expect(formData.get("published")).toBe("0");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("offers no sale for a volume holding no episodes", async () => {
    await renderForm({ episodeIds: [] });

    expect(
      screen.getByRole("button", { name: "Put on sale" }).matches(":disabled")
    ).toBe(true);
  });
});
