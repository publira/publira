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
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminPageTestProvider } from "#components/admin-page-test-provider";

import { ChangeBirthDateButton } from "./change-birth-date-button";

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

vi.mock("../_lib/actions", () => ({
  setReaderBirthDateAction: (
    _previousState: ActionForm.State,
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

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
  save.formData = undefined;
});

describe("ChangeBirthDateButton", () => {
  // The date is typed into the dialog, so reopening it while the save is in
  // flight would offer to change the value that save already carries.
  it("posts the reader and the new date, and closes the dialog's trigger while it is being saved", async () => {
    render(
      <ChangeBirthDateButton
        birthDate="2000-01-01"
        name="Ada Lovelace"
        publicId="READER001"
        readerId="01920000-0000-7000-8000-000000000001"
        tenantId="TENANT001"
      />,
      { wrapper: AdminPageTestProvider }
    );
    const trigger = screen.getByRole("button", { name: "Change" });

    fireEvent.click(trigger);
    fireEvent.change(await screen.findByLabelText("Birth date"), {
      target: { value: "2010-05-05" },
    });
    expect(save.formData).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(trigger.matches(":disabled")).toBe(true);
    });
    expect(Object.fromEntries(save.formData ?? [])).toEqual({
      birth_date: "2010-05-05",
      public_id: "READER001",
      reader_id: "01920000-0000-7000-8000-000000000001",
      tenant_id: "TENANT001",
    });

    save.current.resolve({ message: "Could not save.", ok: false });
    await waitFor(() => {
      expect(trigger.matches(":disabled")).toBe(false);
    });
  });

  it("posts an empty date when the field is cleared", async () => {
    render(
      <ChangeBirthDateButton
        birthDate="2000-01-01"
        name="Ada Lovelace"
        publicId="READER001"
        readerId="01920000-0000-7000-8000-000000000001"
        tenantId="TENANT001"
      />,
      { wrapper: AdminPageTestProvider }
    );

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.change(await screen.findByLabelText("Birth date"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(save.formData).toBeDefined();
    });
    expect(save.formData?.get("birth_date")).toBe("");

    save.current.resolve({ message: "Could not save.", ok: false });
    expect(await screen.findByText("Could not save.")).toBeDefined();
  });

  it("posts nothing when the dialog is cancelled", async () => {
    render(
      <ChangeBirthDateButton
        birthDate="2000-01-01"
        name="Ada Lovelace"
        publicId="READER001"
        readerId="01920000-0000-7000-8000-000000000001"
        tenantId="TENANT001"
      />,
      { wrapper: AdminPageTestProvider }
    );

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.change(await screen.findByLabelText("Birth date"), {
      target: { value: "2010-05-05" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(save.formData).toBeUndefined();
  });

  // Enter in the date field submits the form without closing the dialog, so
  // the field and its Save button stay in front of the operator. A second Save
  // would post without the closed field, which clears the date.
  it("closes the date field and Save while a save submitted from the field is in flight", async () => {
    render(
      <ChangeBirthDateButton
        birthDate="2000-01-01"
        name="Ada Lovelace"
        publicId="READER001"
        readerId="01920000-0000-7000-8000-000000000001"
        tenantId="TENANT001"
      />,
      { wrapper: AdminPageTestProvider }
    );

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const field = await screen.findByLabelText<HTMLInputElement>("Birth date");
    fireEvent.change(field, { target: { value: "2010-05-05" } });
    const { form } = field;

    if (!form) {
      throw new Error("the date field belongs to no form");
    }

    fireEvent.submit(form);

    await waitFor(() => {
      expect(field.disabled).toBe(true);
    });
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled
    ).toBe(true);

    save.current.resolve({ message: "Could not save.", ok: false });
    await waitFor(() => {
      expect(field.disabled).toBe(false);
    });
  });
});
