// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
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
import { z } from "zod";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import { TEST_EMAIL_RECIPIENT_TYPE_CUSTOM } from "#lib/email-settings-shared";
import type { TenantSmtpSettings } from "#lib/email-settings-shared";
import {
  SECRET_UPDATE_MODE_CLEAR,
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
  secretFormModeSchema,
  toSecretUpdateMode,
} from "#lib/secret-update";

import type {
  TenantEmailSettingsFormState,
  TenantSmtpTestFormState,
} from "../email-types";
import { TenantEmailSettingsForm } from "./tenant-email-settings-form";

const { actions } = vi.hoisted(() => ({
  actions: {
    save: (
      _previousState: TenantEmailSettingsFormState,
      _formData: FormData
    ): Promise<TenantEmailSettingsFormState> => Promise.resolve(null),
    test: (
      _previousState: TenantSmtpTestFormState,
      _formData: FormData
    ): Promise<TenantSmtpTestFormState> => Promise.resolve(null),
  },
}));

vi.mock("../_lib/actions", () => ({
  sendTenantSmtpTestEmailAction: (
    previousState: TenantSmtpTestFormState,
    formData: FormData
  ) => actions.test(previousState, formData),
  updateTenantEmailSettingsAction: (
    previousState: TenantEmailSettingsFormState,
    formData: FormData
  ) => actions.save(previousState, formData),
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

const storedSettings = (
  overrides: Partial<TenantSmtpSettings> = {}
): TenantSmtpSettings => ({
  encryption: "starttls",
  fromAddress: "mail@tenant.example",
  fromName: "Tenant Mail",
  hasPassword: true,
  host: "smtp.tenant.example",
  port: 587,
  replyTo: "",
  revision: 5n,
  smtpOverrideEnabled: true,
  username: "tenant-user",
  ...overrides,
});

const EnglishConsole = ({ children }: { children: ReactNode }) => (
  <AdminLocaleTestProvider locale="en">{children}</AdminLocaleTestProvider>
);

const renderForm = async (
  settings: TenantSmtpSettings | undefined,
  {
    canEdit = true,
    loadErrorMessage,
    saveAction = () => Promise.resolve(null),
    testAction = () => Promise.resolve(null),
  }: {
    canEdit?: boolean;
    loadErrorMessage?: string;
    saveAction?: (
      previousState: TenantEmailSettingsFormState,
      formData: FormData
    ) => Promise<TenantEmailSettingsFormState>;
    testAction?: (
      previousState: TenantSmtpTestFormState,
      formData: FormData
    ) => Promise<TenantSmtpTestFormState>;
  } = {}
) => {
  actions.save = saveAction;
  actions.test = testAction;
  await act(() => {
    render(
      <TenantEmailSettingsForm
        canEdit={canEdit}
        fromNamePlaceholder="Tenant"
        initialSettings={settings}
        loadErrorMessage={loadErrorMessage}
        tenantId="TENANT001"
      />,
      { wrapper: EnglishConsole }
    );
  });
};

const refusedSave = () =>
  vi.fn((_previousState: TenantEmailSettingsFormState, _formData: FormData) =>
    Promise.resolve<TenantEmailSettingsFormState>({
      message: "Could not save.",
      ok: false,
    })
  );

/** What the Action asks the API to do with the stored password, from a post. */
const passwordUpdateMode = (formData: FormData | undefined) =>
  toSecretUpdateMode(
    secretFormModeSchema.parse(formData?.get("password_mode")),
    z.string().catch("").parse(formData?.get("password"))
  );

const passwordBox = () => {
  const password = document.querySelector<HTMLInputElement>(
    'input[name="password"]'
  );

  if (!password) {
    throw new Error("The form has no password box open.");
  }

  return password;
};

const testButton = () =>
  screen.getByRole<HTMLButtonElement>("button", {
    name: "Test the connection",
  });

const overrideCheckbox = () =>
  screen.getByRole("checkbox", { name: "Use this tenant's own SMTP server" });

/**
 * Whether a control refuses input, whichever way it says so. A native control
 * its `<fieldset>` closes keeps `disabled` false and matches `:disabled`, and
 * the checkboxes are Base UI ones that say so with `aria-disabled`.
 */
const isClosed = (element: HTMLElement) =>
  element.matches(":disabled") ||
  element.getAttribute("aria-disabled") === "true";

const settingsControls = () => [
  overrideCheckbox(),
  screen.getByRole("textbox", { name: /Host/u }),
  screen.getByRole("spinbutton", { name: /Port/u }),
  screen.getByRole("textbox", { name: /Username/u }),
  screen.getByRole("button", { name: "Change" }),
  screen.getByRole("button", { name: "Remove" }),
  screen.getByRole("combobox", { name: /Encryption/u }),
  screen.getByRole("textbox", { name: /Sender name/u }),
  screen.getByRole("textbox", { name: /Sender email address/u }),
  screen.getByRole("textbox", { name: /Reply-to address/u }),
  testButton(),
];

afterEach(() => {
  cleanup();
});

const saveButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Save" });

describe("TenantEmailSettingsForm", () => {
  it("shows a member who is not an administrator the stored settings read-only", async () => {
    await renderForm(storedSettings(), { canEdit: false });

    expect(
      screen.getByText(
        "Only a tenant administrator can change this setting. You have read-only access."
      )
    ).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /Host/u })).toHaveProperty(
      "value",
      "smtp.tenant.example"
    );

    for (const control of settingsControls()) {
      expect(isClosed(control)).toBe(true);
    }

    expect(saveButton().disabled).toBe(true);
  });

  // A save sends every field, so one made from blank stand-ins would turn the
  // override off, or clear the stored username and password.
  it("closes the save and the connection test while the settings could not be read", async () => {
    await renderForm(undefined, {
      loadErrorMessage: "Could not load the email settings.",
    });

    expect(screen.getByText("Could not load the email settings.")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.querySelector('input[name="password"]')).toBeNull();
    expect(saveButton().disabled).toBe(true);
    expect(testButton().disabled).toBe(true);
  });

  // The test message goes out over the tenant's own SMTP server. A tenant that
  // overrides nothing sends over the platform relay instead, whose settings the
  // platform console owns and tests, and whose credentials the tenant console's
  // database role cannot read.
  it("offers the connection test only while the override is on", async () => {
    await renderForm(storedSettings({ smtpOverrideEnabled: false }));

    expect(testButton().disabled).toBe(true);

    await act(() => {
      fireEvent.click(overrideCheckbox());
    });

    expect(testButton().disabled).toBe(false);
  });

  it("offers the connection test for stored override settings", async () => {
    await renderForm(storedSettings());

    expect(testButton().disabled).toBe(false);
  });

  // A save carries every field the form held when it was submitted, so a
  // change made while it is in flight would sit in the form unsaved. A test
  // started meanwhile would send the fields the save has closed, which a
  // disabled control leaves out of the form, so it waits too.
  it("closes the fields and the connection test while the save is in flight", async () => {
    const save = Promise.withResolvers<TenantEmailSettingsFormState>();
    await renderForm(storedSettings(), { saveAction: () => save.promise });

    for (const control of settingsControls()) {
      expect(isClosed(control)).toBe(false);
    }

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      for (const control of settingsControls()) {
        expect(isClosed(control)).toBe(true);
      }
    });

    // A transition left open would hold back every later test's Action.
    save.resolve(null);
    await waitFor(() => {
      expect(testButton().matches(":disabled")).toBe(false);
    });
  });

  // The test runs against what the form holds, saved or not, so an operator
  // who tests an edit and then saves it has to find the edit still there.
  it("keeps the typed settings once the connection test settles", async () => {
    const testAction = vi.fn(
      (_previousState: TenantSmtpTestFormState, _formData: FormData) =>
        Promise.resolve<TenantSmtpTestFormState>({
          message: "Test email sent.",
          ok: true,
          recipientEmail: "admin@tenant.example",
        })
    );

    await renderForm(storedSettings(), { testAction });

    const typed = [
      [/Host/u, "smtp.edited.example"],
      [/Port/u, "2525"],
      [/Username/u, "edited-user"],
      [/Sender name/u, "Edited Mail"],
      [/Sender email address/u, "edited@tenant.example"],
      [/Reply-to address/u, "support@tenant.example"],
    ] as const;

    for (const [label, value] of typed) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }

    fireEvent.click(testButton());
    fireEvent.click(
      await screen.findByRole("button", { name: "Run the test" })
    );

    await screen.findByText("Test email sent.");
    expect(testAction.mock.calls[0]?.[1].get("host")).toBe(
      "smtp.edited.example"
    );

    for (const [label, value] of typed) {
      expect(screen.getByLabelText(label)).toHaveProperty("value", value);
    }
  });

  it("sends the test to the typed address once it is not sent to the operator", async () => {
    const testAction = vi.fn(
      (_previousState: TenantSmtpTestFormState, _formData: FormData) =>
        Promise.resolve<TenantSmtpTestFormState>({
          message: "Test email sent.",
          ok: true,
          recipientEmail: "recipient@example.com",
        })
    );

    await renderForm(storedSettings(), { testAction });

    fireEvent.click(testButton());
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Send it to myself" })
    );
    fireEvent.change(
      await screen.findByRole("textbox", { name: /Recipient email address/u }),
      { target: { value: "recipient@example.com" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Run the test" }));

    await screen.findByText("Test email sent.");
    const posted = testAction.mock.calls[0]?.[1];
    expect(posted?.get("recipient_type")).toBe(
      String(TEST_EMAIL_RECIPIENT_TYPE_CUSTOM)
    );
    expect(posted?.get("recipient_email")).toBe("recipient@example.com");
  });

  // The test carries the recipient chosen when it was started, so a change
  // made while it is in flight would not be where the message went.
  it("closes the recipient while the connection test is in flight", async () => {
    const test = Promise.withResolvers<TenantSmtpTestFormState>();
    await renderForm(storedSettings(), { testAction: () => test.promise });

    fireEvent.click(testButton());

    const sendToSelf = await screen.findByRole("checkbox", {
      name: "Send it to myself",
    });

    fireEvent.click(sendToSelf);

    const recipient = await screen.findByRole<HTMLInputElement>("textbox", {
      name: /Recipient email address/u,
    });

    fireEvent.change(recipient, {
      target: { value: "recipient@example.com" },
    });

    expect(isClosed(sendToSelf)).toBe(false);
    expect(recipient.disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Run the test" }));

    await waitFor(() => {
      expect(isClosed(sendToSelf)).toBe(true);
      expect(recipient.disabled).toBe(true);
    });

    // A transition left open would hold back every later test's Action.
    test.resolve(null);
    await waitFor(() => {
      expect(recipient.disabled).toBe(false);
    });
  });

  // The API refuses a save over settings another one moved on, which it can
  // only tell from the revision the form was rendered with.
  it("posts the revision the settings were read at with the save", async () => {
    const saveAction = refusedSave();
    await renderForm(storedSettings(), { saveAction });

    fireEvent.click(saveButton());

    await screen.findByText("Could not save.");
    expect(saveAction.mock.calls[0]?.[1].get("revision")).toBe("5");
  });

  it("keeps the stored password until the administrator asks to change it", async () => {
    const saveAction = refusedSave();
    await renderForm(storedSettings(), { saveAction });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Could not save.");
    const formData = saveAction.mock.calls[0]?.[1];
    expect(formData?.get("password_mode")).toBe("keep");
    expect(passwordUpdateMode(formData)).toBe(SECRET_UPDATE_MODE_UNCHANGED);
    expect(formData?.has("password")).toBe(false);
  });

  it("saves without a username or a password for a relay that takes no credentials", async () => {
    const saveAction = refusedSave();
    await renderForm(storedSettings({ hasPassword: false, username: "" }), {
      saveAction,
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Could not save.");
    const blank = saveAction.mock.calls[0]?.[1];
    expect(blank?.get("username")).toBe("");
    expect(blank?.get("password")).toBe("");
    expect(passwordUpdateMode(blank)).toBe(SECRET_UPDATE_MODE_UNCHANGED);

    fireEvent.change(passwordBox(), { target: { value: "new-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(saveAction).toHaveBeenCalledTimes(2);
    });
    expect(passwordUpdateMode(saveAction.mock.calls[1]?.[1])).toBe(
      SECRET_UPDATE_MODE_REPLACE
    );
  });

  // An empty box means the same here as for every other stored secret, so an
  // administrator who opens it and saves without typing loses nothing.
  it("keeps the stored password when its box is opened and left empty", async () => {
    const saveAction = refusedSave();
    await renderForm(storedSettings(), { saveAction });

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Could not save.");
    const formData = saveAction.mock.calls[0]?.[1];
    expect(formData?.get("password")).toBe("");
    expect(formData?.get("password_mode")).toBe("replace");
    expect(passwordUpdateMode(formData)).toBe(SECRET_UPDATE_MODE_UNCHANGED);
  });

  // Moving saved credentials to a relay that takes none has to be able to drop
  // the stored password, which a blank username would otherwise be refused beside.
  it("removes the stored password through its remove control", async () => {
    const saveAction = refusedSave();
    await renderForm(storedSettings(), { saveAction });

    fireEvent.change(screen.getByLabelText(/Username/u), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Removed when you save.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(screen.queryByText("Removed when you save.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Could not save.");
    const formData = saveAction.mock.calls[0]?.[1];
    expect(formData?.get("username")).toBe("");
    expect(formData?.has("password")).toBe(false);
    expect(formData?.get("password_mode")).toBe("clear");
    expect(passwordUpdateMode(formData)).toBe(SECRET_UPDATE_MODE_CLEAR);
  });

  // The box opened again is empty, whatever it held before the change was
  // cancelled, so saving it as it is keeps the stored password.
  it("forgets a password typed before the change was cancelled", async () => {
    const saveAction = refusedSave();
    await renderForm(storedSettings(), { saveAction });

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.change(passwordBox(), { target: { value: "abandoned" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel the change" }));
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Could not save.");
    const formData = saveAction.mock.calls[0]?.[1];
    expect(formData?.get("password")).toBe("");
    expect(passwordUpdateMode(formData)).toBe(SECRET_UPDATE_MODE_UNCHANGED);
  });

  it("explains under the username what leaving it blank means", async () => {
    await renderForm(storedSettings());

    const description = screen.getByText(
      "Leave blank for a relay that takes no credentials; email is then sent without authenticating."
    );

    expect(
      screen.getByLabelText(/Username/u).getAttribute("aria-describedby")
    ).toContain(description.id);
  });

  it("says what an empty box does only while the stored password is open", async () => {
    const note =
      "Saving with this box empty keeps the stored password. To remove it, cancel the change and choose Remove.";

    await renderForm(storedSettings());

    expect(screen.queryByText(note)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByText(note)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel the change" }));
    expect(screen.queryByText(note)).toBeNull();

    cleanup();
    await renderForm(storedSettings({ hasPassword: false, username: "" }));
    expect(screen.queryByText(note)).toBeNull();
  });

  it("shows the refusal of a username over None on the encryption field", async () => {
    const refusal =
      "To authenticate with a username, choose TLS or STARTTLS: with None, the password would be sent unencrypted. To send without authenticating, clear the username.";

    const saveAction = vi.fn(
      (_previousState: TenantEmailSettingsFormState, _formData: FormData) =>
        Promise.resolve<TenantEmailSettingsFormState>({
          fieldErrors: { encryption: refusal },
          message: "Please check the information you entered.",
          ok: false,
        })
    );

    await renderForm(storedSettings({ encryption: "none" }), { saveAction });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const message = await screen.findByText(refusal);
    expect(saveAction.mock.calls[0]?.[1].get("encryption")).toBe("none");
    const encryption = screen.getByRole("combobox", { name: /Encryption/u });
    expect(encryption.parentElement?.contains(message)).toBe(true);
  });

  it("shows the refusal of a password without a username on the username field", async () => {
    const refusal =
      "A password needs a username. Enter the username, or remove the password to send without authenticating.";

    const saveAction = vi.fn(
      (_previousState: TenantEmailSettingsFormState, _formData: FormData) =>
        Promise.resolve<TenantEmailSettingsFormState>({
          fieldErrors: { username: refusal },
          message: "Please check the information you entered.",
          ok: false,
        })
    );

    await renderForm(storedSettings({ hasPassword: false, username: "" }), {
      saveAction,
    });

    fireEvent.change(passwordBox(), { target: { value: "new-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const message = await screen.findByText(refusal);
    const sent = saveAction.mock.calls[0]?.[1];
    expect(sent?.get("username")).toBe("");
    expect(sent?.get("password")).toBe("new-secret");
    const username = screen.getByLabelText(/Username/u);
    expect(username.parentElement?.contains(message)).toBe(true);
    expect(username).toHaveProperty("value", "");
    expect(passwordBox().value).toBe("new-secret");
  });

  it("shows the refusal to keep the stored password for another server on the password field", async () => {
    const refusal =
      "The saved password is kept only for the server it was saved for. To save another host, port, username, or encryption, choose Change and enter the password again.";

    const saveAction = vi.fn(
      (_previousState: TenantEmailSettingsFormState, _formData: FormData) =>
        Promise.resolve<TenantEmailSettingsFormState>({
          fieldErrors: { password: refusal },
          message: "Please check the information you entered.",
          ok: false,
        })
    );

    await renderForm(storedSettings(), { saveAction });

    fireEvent.change(screen.getByLabelText(/Host/u), {
      target: { value: "smtp.elsewhere.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const message = await screen.findByText(refusal);
    const sent = saveAction.mock.calls[0]?.[1];
    expect(sent?.get("host")).toBe("smtp.elsewhere.example");
    expect(sent?.get("password_mode")).toBe("keep");
    const change = screen.getByRole("button", { name: "Change" });
    expect(change.parentElement?.parentElement?.contains(message)).toBe(true);
  });
});
