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
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import type { SeriesListItem } from "../series-types";
import { SeriesEyeCatchForm } from "./series-eye-catch-form";

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

// The image field is a client control, which reads its own copy from the
// catalog the console layout provides, and a save answers in a toast the
// layout draws.
const EnglishConsole = ({ children }: { children: ReactNode }) => (
  <AdminLocaleTestProvider locale="en">
    <Toast.Provider>
      {children}
      <Toast.Stack aria-label="Action results">
        <Toast.Close aria-label="Close" />
      </Toast.Stack>
    </Toast.Provider>
  </AdminLocaleTestProvider>
);

const series: SeriesListItem = {
  ageRating: "all",
  availability: "all",
  bundleDiscountPercent: 0,
  creatorCredits: [],
  eyeCatchImageUpdatedAt: "2026-01-01T00:00:00Z",
  eyeCatchImageVariants: [
    {
      contentType: "image/webp",
      fileSizeBytes: 1024n,
      height: 3200,
      label: "portrait_2400w",
      url: "https://cdn.example.com/series/SERIES001/3x4.webp",
      variantType: "portrait",
      width: 2400,
    },
  ],
  genreIds: [],
  id: "SERIES001-ID",
  isPublished: false,
  labelId: "LABEL001",
  labelName: "Label A",
  publicId: "SERIES001",
  publishedAt: "",
  readingPeriodHours: 72,
  rentalPeriodHours: 0,
  scheduleWeekdays: [],
  status: "ongoing",
  synopsis: "A synopsis",
  tagNames: [],
  title: "Existing Series",
};

const save = { current: Promise.withResolvers<ActionForm.State>() };

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
});

const submittedControls = () => [
  screen.getByLabelText<HTMLInputElement>("Cover image"),
  screen.getByRole<HTMLButtonElement>("button", {
    name: "Select a cover image",
  }),
  screen.getByRole<HTMLButtonElement>("button", {
    name: "Delete the current cover image",
  }),
];

describe("SeriesEyeCatchForm", () => {
  // The Action carries the image and the delete flag the form held when it was
  // submitted, so a change made while it is in flight would not be saved.
  it("closes the image controls while the save is in flight", async () => {
    await act(() => {
      render(
        <SeriesEyeCatchForm
          action={() => save.current.promise}
          series={series}
          tenantId="TENANT001"
        />,
        { wrapper: EnglishConsole }
      );
    });

    for (const control of submittedControls()) {
      expect(control.disabled).toBe(false);
    }

    fireEvent.click(screen.getByRole("button", { name: "Update cover image" }));

    await waitFor(() => {
      for (const control of submittedControls()) {
        expect(control.disabled).toBe(true);
      }
    });
  });

  // The basics tab's saves answer in a toast once they redirect, and this tab
  // answers the same way rather than under its form.
  it("answers a save in a toast", async () => {
    const message = "Cover image updated.";

    await act(() => {
      render(
        <SeriesEyeCatchForm
          action={() => Promise.resolve({ message, ok: true })}
          series={series}
          tenantId="TENANT001"
        />,
        { wrapper: EnglishConsole }
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Update cover image" }));

    const toast = await screen.findByText(message);

    expect(toast.closest("form")).toBeNull();
    expect(screen.getAllByText(message)).toHaveLength(1);
  });

  // The tab edits the image alone, so it posts nothing else about the series:
  // a title, a credit, or a publication saved from another tab since this one
  // was opened is not written back.
  it("posts the image and the ids alone", async () => {
    const submitted = Promise.withResolvers<FormData>();

    await act(() => {
      render(
        <SeriesEyeCatchForm
          action={(_state, formData) => {
            submitted.resolve(formData);

            return Promise.resolve(null);
          }}
          series={series}
          tenantId="TENANT001"
        />,
        { wrapper: EnglishConsole }
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Update cover image" }));

    const formData = await submitted.promise;

    expect(formData.get("series_id")).toBe("SERIES001-ID");
    expect(formData.get("series_public_id")).toBe("SERIES001");
    expect(new Set(formData.keys())).toEqual(
      new Set([
        "clear_eye_catch_image",
        "current_eye_catch_image_updated_at",
        "eye_catch_image",
        "series_id",
        "series_public_id",
        "tenant_id",
      ])
    );
  });
});
