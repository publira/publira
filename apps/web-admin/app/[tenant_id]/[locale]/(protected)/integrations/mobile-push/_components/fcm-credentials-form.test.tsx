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

import { FcmCredentialsForm } from "./fcm-credentials-form";

const { save } = vi.hoisted(() => ({
  save: { current: Promise.withResolvers<ActionForm.State>() },
}));

vi.mock("../_lib/actions", () => ({
  saveFcmCredentialsAction: () => save.current.promise,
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

// Deleting the credentials is a form of its own.
vi.mock("./fcm-credentials-delete-button", () => ({
  FcmCredentialsDeleteButton: () => null,
}));

const fields = () => [
  screen.getByRole("textbox", { name: /Firebase project ID/u }),
  screen.getByLabelText(/Service account key file/u),
];

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
});

describe("FcmCredentialsForm", () => {
  it("shows the reason and no field when the read fails", () => {
    render(
      <FcmCredentialsForm
        loadErrorMessage="Could not load the mobile push settings. Please try again later."
        locale="en"
        tenantId="TENANT001"
        timeZone="UTC"
      />
    );

    expect(
      screen.getByText(
        "Could not load the mobile push settings. Please try again later."
      )
    ).toBeDefined();
    expect(
      screen.queryByText(
        bindMessages(
          sharedCatalog("en"),
          "en"
        )("admin.settings.mobile_push.unconfigured")
      )
    ).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByLabelText(/Service account key file/u)).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Save the credentials",
      }).disabled
    ).toBe(true);
  });

  it("shows what is stored and words the save as a replacement once credentials are configured", () => {
    render(
      <FcmCredentialsForm
        locale="en"
        settings={{
          clientEmail: "push@example-app.iam.gserviceaccount.com",
          configured: true,
          projectId: "example-app",
          updatedAt: "2026-04-30T16:30:00Z",
        }}
        tenantId="TENANT001"
        timeZone="Asia/Tokyo"
      />
    );

    expect(
      screen.getByText(
        "Mobile push is on. Notifications to the app are sent with the credentials below."
      )
    ).toBeDefined();
    expect(screen.queryByText(/^Mobile push is off\./u)).toBeNull();
    expect(
      screen.getAllByRole("definition").map((value) => value.textContent)
    ).toEqual([
      "example-app",
      "push@example-app.iam.gserviceaccount.com",
      "May 1, 2026, 1:30 AM",
    ]);
    expect(
      screen.getByRole<HTMLInputElement>("textbox", {
        name: /Firebase project ID/u,
      }).value
    ).toBe("example-app");
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Replace the credentials",
      }).disabled
    ).toBe(false);
    expect(
      screen.queryByRole("button", { name: "Save the credentials" })
    ).toBeNull();
  });

  // The Action carries what the form held when it was submitted, so a change
  // made while it is in flight would sit under the success message unsaved.
  it("closes the credentials while their save is in flight", async () => {
    render(
      <FcmCredentialsForm
        locale="en"
        settings={{
          clientEmail: "",
          configured: false,
          projectId: "",
          updatedAt: "",
        }}
        tenantId="TENANT001"
        timeZone="UTC"
      />
    );

    for (const field of fields()) {
      expect(field.matches(":disabled")).toBe(false);
    }

    // jsdom cannot hand a file input a file its validation sees, so the form is
    // submitted past the check a browser would pass once a key file is chosen.
    const { form } = screen.getByRole<HTMLButtonElement>("button", {
      name: "Save the credentials",
    });

    if (!form) {
      throw new Error("the save button belongs to no form");
    }

    fireEvent.submit(form);

    await waitFor(() => {
      for (const field of fields()) {
        expect(field.matches(":disabled")).toBe(true);
      }
    });

    save.current.resolve({ message: "Could not save.", ok: false });
    await waitFor(() => {
      expect(fields()[0].matches(":disabled")).toBe(false);
    });
  });
});
