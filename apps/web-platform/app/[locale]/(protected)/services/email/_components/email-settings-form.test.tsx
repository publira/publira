// @vitest-environment jsdom

import {
  SECRET_UPDATE_MODE_CLEAR,
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
  secretFormModeSchema,
  toSecretUpdateMode,
} from "@publira/utils/secret-update";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { MessageProps } from "#components/message";
import { PlatformOperatorFieldset } from "#components/platform-operator-fieldset";
import { verifyPlatformSession } from "#lib/auth-session";
import type { PlatformSmtpSettings } from "#lib/email-settings-shared";
import { TEST_EMAIL_RECIPIENT_TYPE_CUSTOM } from "#lib/email-settings-shared";
import { getMessagesFor } from "#lib/messages";
import type { PlatformMessageAccessor } from "#lib/messages";

import type {
  PlatformEmailSettingsFormState,
  PlatformSmtpTestFormState,
} from "../_lib/actions";
import { EmailSettingsForm } from "./email-settings-form";

/** The catalog the mocked `<Message>` renders from, once a test resolves it. */
interface CatalogState {
  t?: PlatformMessageAccessor;
}

const state = vi.hoisted((): CatalogState => ({}));

// `<Message>` is an async Server Component that only the Next.js compiler can
// render. The catalog is the real one, resolved ahead so the tree renders
// without suspending.
vi.mock("#components/message", () => ({
  Message: ({ message, values }: MessageProps) => state.t?.(message, values),
}));

vi.mock("#lib/auth-session", () => ({ verifyPlatformSession: vi.fn() }));

const storedSettings: PlatformSmtpSettings = {
  encryption: "starttls",
  fromAddress: "mail@platform.example",
  hasPassword: true,
  host: "smtp.platform.example",
  port: 587,
  replyTo: "",
  revision: 1n,
  username: "platform-user",
};

/** What the Action asks the API to do with the stored password, from a post. */
const passwordUpdateMode = (formData: FormData | undefined) =>
  toSecretUpdateMode(
    secretFormModeSchema.parse(formData?.get("password_mode")),
    z.string().catch("").parse(formData?.get("password"))
  );

const idleSaveAction = () =>
  Promise.resolve<PlatformEmailSettingsFormState>(null);

const idleTestAction = () => Promise.resolve<PlatformSmtpTestFormState>(null);

const renderForm = ({
  initialSettings = storedSettings,
  saveAction = idleSaveAction,
  testAction = idleTestAction,
}: {
  initialSettings?: PlatformSmtpSettings;
  saveAction?: (
    previousState: PlatformEmailSettingsFormState,
    formData: FormData
  ) => Promise<PlatformEmailSettingsFormState>;
  testAction?: (
    previousState: PlatformSmtpTestFormState,
    formData: FormData
  ) => Promise<PlatformSmtpTestFormState>;
}) =>
  render(
    <EmailSettingsForm
      initialSettings={initialSettings}
      saveAction={saveAction}
      testAction={testAction}
    />
  );

beforeEach(async () => {
  state.t = await getMessagesFor("en");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("EmailSettingsForm", () => {
  it("shows an auditor the stored settings with every control disabled", async () => {
    vi.mocked(verifyPlatformSession).mockResolvedValue({
      name: "Avery Quinn",
      publicId: "operator_001",
      role: "platform_auditor",
    });

    render(
      await PlatformOperatorFieldset({
        children: (
          <EmailSettingsForm
            initialSettings={storedSettings}
            saveAction={idleSaveAction}
            testAction={idleTestAction}
          />
        ),
      })
    );

    expect(screen.getByLabelText(/^Host/u)).toHaveProperty(
      "value",
      "smtp.platform.example"
    );

    const controls = ["button", "combobox", "radio", "textbox"].flatMap(
      (role) => screen.queryAllByRole(role)
    );

    expect(controls).toContain(screen.getByRole("button", { name: "Save" }));
    expect(controls).toContain(
      screen.getByRole("button", { name: "Test connection" })
    );
    expect(
      controls.filter(
        (control) =>
          !control.matches(":disabled") &&
          control.getAttribute("aria-disabled") !== "true"
      )
    ).toEqual([]);
    expect(
      screen.getByText(
        "Only an Operator or a Super admin can change this. You have read-only access."
      )
    ).toBeTruthy();
  });

  // Without the stored settings there is no revision to save against, so a
  // form filled in from blank stand-ins could only be refused as a conflict.
  it("closes the save and the connection test while the settings could not be read", () => {
    render(
      <EmailSettingsForm
        loadErrorMessage="Could not load the email settings."
        saveAction={idleSaveAction}
        testAction={idleTestAction}
      />
    );

    expect(screen.getByText("Could not load the email settings.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.querySelector('input[name="revision"]')).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Test connection",
      }).disabled
    ).toBe(true);
  });

  // The test runs against what the form holds, saved or not, so an operator
  // who tests an edit and then saves it has to find the edit still there.
  it("keeps the typed settings once the connection test settles", async () => {
    const testAction = vi.fn(
      (_previousState: PlatformSmtpTestFormState, _formData: FormData) =>
        Promise.resolve<PlatformSmtpTestFormState>({
          message: "Test email sent.",
          ok: true,
          recipientEmail: "operator@platform.example",
        })
    );

    renderForm({ testAction });

    const typed = [
      [/Host/u, "smtp.edited.example"],
      [/Port/u, "2525"],
      [/Username/u, "edited-user"],
      [/From address/u, "edited@platform.example"],
      [/Reply-to address/u, "support@platform.example"],
    ] as const;

    for (const [label, value] of typed) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    fireEvent.click(await screen.findByRole("button", { name: "Send test" }));

    await screen.findByText("Test email sent.");
    expect(testAction.mock.calls[0]?.[1].get("host")).toBe(
      "smtp.edited.example"
    );

    for (const [label, value] of typed) {
      expect(screen.getByLabelText(label)).toHaveProperty("value", value);
    }
  });

  it("sends the test to another address once Send to me is cleared", async () => {
    const testAction = vi.fn(
      (_previousState: PlatformSmtpTestFormState, _formData: FormData) =>
        Promise.resolve<PlatformSmtpTestFormState>({
          message: "Could not send the test email.",
          ok: false,
        })
    );

    renderForm({ testAction });

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    const sendToSelf = await screen.findByRole("checkbox", {
      name: "Send to me",
    });

    expect(screen.queryByLabelText(/Recipient email address/u)).toBeNull();

    fireEvent.click(sendToSelf);
    fireEvent.change(screen.getByLabelText(/Recipient email address/u), {
      target: { value: "someone@platform.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send test" }));

    await screen.findByText("Could not send the test email.");
    const formData = testAction.mock.calls[0]?.[1];
    expect(formData?.get("recipient_type")).toBe(
      String(TEST_EMAIL_RECIPIENT_TYPE_CUSTOM)
    );
    expect(formData?.get("recipient_email")).toBe("someone@platform.example");
  });

  it("keeps the stored password until the operator asks to change it", async () => {
    const saveAction = vi.fn(
      (_previousState: PlatformEmailSettingsFormState, _formData: FormData) =>
        Promise.resolve<PlatformEmailSettingsFormState>({
          message: "Could not save.",
          ok: false,
        })
    );

    renderForm({ saveAction });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Could not save.");
    const formData = saveAction.mock.calls[0]?.[1];
    expect(formData?.get("password_mode")).toBe("keep");
    expect(passwordUpdateMode(formData)).toBe(SECRET_UPDATE_MODE_UNCHANGED);
    expect(formData?.has("password")).toBe(false);
    expect(formData?.get("revision")).toBe("1");
  });

  it("saves without a username or a password for a relay that takes no credentials", async () => {
    const saveAction = vi.fn(
      (_previousState: PlatformEmailSettingsFormState, _formData: FormData) =>
        Promise.resolve<PlatformEmailSettingsFormState>({
          message: "Could not save.",
          ok: false,
        })
    );

    const { container } = renderForm({
      initialSettings: { ...storedSettings, hasPassword: false, username: "" },
      saveAction,
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Could not save.");
    const blank = saveAction.mock.calls[0]?.[1];
    expect(blank?.get("username")).toBe("");
    expect(blank?.get("password")).toBe("");
    expect(passwordUpdateMode(blank)).toBe(SECRET_UPDATE_MODE_UNCHANGED);

    const password = container.querySelector<HTMLInputElement>(
      'input[name="password"]'
    );

    if (!password) {
      throw new Error("The form has no password box with nothing stored.");
    }

    fireEvent.change(password, { target: { value: "new-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(saveAction).toHaveBeenCalledTimes(2);
    });
    expect(passwordUpdateMode(saveAction.mock.calls[1]?.[1])).toBe(
      SECRET_UPDATE_MODE_REPLACE
    );
  });

  // An empty box means the same here as for every other stored secret, so an
  // operator who opens it and saves without typing loses nothing.
  it("keeps the stored password when its box is opened and left empty", async () => {
    const saveAction = vi.fn(
      (_previousState: PlatformEmailSettingsFormState, _formData: FormData) =>
        Promise.resolve<PlatformEmailSettingsFormState>({
          message: "Could not save.",
          ok: false,
        })
    );

    renderForm({ saveAction });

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
    const saveAction = vi.fn(
      (_previousState: PlatformEmailSettingsFormState, _formData: FormData) =>
        Promise.resolve<PlatformEmailSettingsFormState>({
          message: "Could not save.",
          ok: false,
        })
    );

    renderForm({ saveAction });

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

  it("explains under the username what leaving it blank means", () => {
    renderForm({});

    const description = screen.getByText(
      "Leave blank for a relay that takes no credentials; email is then sent without authenticating."
    );

    expect(
      screen.getByLabelText(/Username/u).getAttribute("aria-describedby")
    ).toBe(description.id);
  });

  it("says what an empty box does only while the stored password is open", () => {
    const note =
      "Saving with this box empty keeps the stored password. To remove it, undo the change and choose Remove.";

    const { unmount } = renderForm({});

    expect(screen.queryByText(note)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByText(note)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo change" }));
    expect(screen.queryByText(note)).toBeNull();

    unmount();
    renderForm({
      initialSettings: { ...storedSettings, hasPassword: false, username: "" },
    });
    expect(screen.queryByText(note)).toBeNull();
  });

  it("shows the refusal of a username over None on the encryption field", async () => {
    const refusal =
      "To authenticate with a username, choose TLS or STARTTLS: with None, the password would be sent unencrypted. To send without authenticating, clear the username.";

    const saveAction = vi.fn(
      (_previousState: PlatformEmailSettingsFormState, _formData: FormData) =>
        Promise.resolve<PlatformEmailSettingsFormState>({
          fieldErrors: { encryption: refusal },
          message: "Please check the information you entered.",
          ok: false,
        })
    );

    renderForm({
      initialSettings: { ...storedSettings, encryption: "none" },
      saveAction,
    });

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
      (_previousState: PlatformEmailSettingsFormState, _formData: FormData) =>
        Promise.resolve<PlatformEmailSettingsFormState>({
          fieldErrors: { username: refusal },
          message: "Please check the information you entered.",
          ok: false,
        })
    );

    const { container } = renderForm({
      initialSettings: { ...storedSettings, hasPassword: false, username: "" },
      saveAction,
    });

    const password = container.querySelector<HTMLInputElement>(
      'input[name="password"]'
    );

    if (!password) {
      throw new Error("The form has no password box with nothing stored.");
    }

    fireEvent.change(password, { target: { value: "new-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const message = await screen.findByText(refusal);
    const sent = saveAction.mock.calls[0]?.[1];
    expect(sent?.get("username")).toBe("");
    expect(sent?.get("password")).toBe("new-secret");
    const username = screen.getByLabelText(/Username/u);
    expect(username.parentElement?.contains(message)).toBe(true);
    expect(username).toHaveProperty("value", "");
    expect(password.value).toBe("new-secret");
  });

  it("shows the refusal to keep the stored password for another server on the password field", async () => {
    const refusal =
      "The saved password is kept only for the server it was saved for. To save another host, port, username, or encryption, choose Change and enter the password again.";

    const saveAction = vi.fn(
      (_previousState: PlatformEmailSettingsFormState, _formData: FormData) =>
        Promise.resolve<PlatformEmailSettingsFormState>({
          fieldErrors: { password: refusal },
          message: "Please check the information you entered.",
          ok: false,
        })
    );

    renderForm({ initialSettings: storedSettings, saveAction });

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

  it("masks a saved password again and sends the revision the save wrote next", async () => {
    const saveAction = vi.fn(
      (_previousState: PlatformEmailSettingsFormState, _formData: FormData) =>
        Promise.resolve<PlatformEmailSettingsFormState>({
          message: "Email settings saved.",
          ok: true,
          settings: { ...storedSettings, revision: 2n },
        })
    );

    const { container } = renderForm({ saveAction });

    fireEvent.click(screen.getByRole("button", { name: "Change" }));

    const password = container.querySelector<HTMLInputElement>(
      'input[name="password"]'
    );

    if (!password) {
      throw new Error("Change did not open the password box.");
    }

    fireEvent.change(password, { target: { value: "new-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Email settings saved.");
    const saved = saveAction.mock.calls[0]?.[1];
    expect(saved?.get("password")).toBe("new-secret");
    expect(passwordUpdateMode(saved)).toBe(SECRET_UPDATE_MODE_REPLACE);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();
    });
    expect(container.querySelector('input[name="password"]')).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveAction).toHaveBeenCalledTimes(2);
    });
    const next = saveAction.mock.calls[1]?.[1];
    expect(next?.get("revision")).toBe("2");
    expect(passwordUpdateMode(next)).toBe(SECRET_UPDATE_MODE_UNCHANGED);
  });

  // A save refreshes the page with the settings it wrote, which reach the
  // mounted form as new defaults.
  it("shows the saved settings without changing a mounted field's default", () => {
    const consoleError = vi.spyOn(console, "error");
    const { rerender } = renderForm({});

    rerender(
      <EmailSettingsForm
        initialSettings={{
          ...storedSettings,
          host: "smtp.saved.example",
          revision: 2n,
        }}
        saveAction={idleSaveAction}
        testAction={idleTestAction}
      />
    );

    expect(screen.getByLabelText(/Host/u)).toHaveProperty(
      "value",
      "smtp.saved.example"
    );
    expect(consoleError).not.toHaveBeenCalledWith(
      expect.stringContaining("Base UI")
    );
  });
});
