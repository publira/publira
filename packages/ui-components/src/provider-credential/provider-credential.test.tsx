// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as ActionForm from "../action-form";
import * as Field from "../field";
import * as ProviderChoice from "../provider-choice";
import * as ProviderEnabled from "../provider-enabled";
import * as ProviderCredential from "./index";

afterEach(() => {
  cleanup();
});

const providers = [
  { displayName: "Amazon SES", id: "ses" },
  { displayName: "SendGrid", id: "sendgrid" },
];

const Form = ({
  action,
  configured,
}: {
  action: (state: ActionForm.State, formData: FormData) => ActionForm.State;
  configured: boolean;
}) => (
  <ActionForm.Root
    action={(state, formData) => Promise.resolve(action(state, formData))}
  >
    <ProviderChoice.Root
      credentialsProvider={configured ? "ses" : ""}
      initialProvider="ses"
    >
      <ProviderChoice.Select providers={providers} />
      <ProviderChoice.ChangeNotice>Deletes them</ProviderChoice.ChangeNotice>
      <ProviderEnabled.Root initialEnabled={false}>
        <ProviderEnabled.Checkbox>Enable</ProviderEnabled.Checkbox>
        <ProviderChoice.Panel provider="ses">
          <ProviderCredential.Root
            configured={configured}
            hint={configured ? "ab••••yz" : ""}
            name="token"
            required
          >
            <Field.Root>
              <ProviderCredential.Label>Token</ProviderCredential.Label>
              <Field.Content>
                <ProviderCredential.While mode="keep">
                  <ProviderCredential.Hint />
                  <ProviderCredential.ModeButton mode="replace">
                    Change
                  </ProviderCredential.ModeButton>
                </ProviderCredential.While>
                <ProviderCredential.While mode="replace">
                  <ProviderCredential.SecretInput />
                </ProviderCredential.While>
              </Field.Content>
            </Field.Root>
          </ProviderCredential.Root>
          <ProviderCredential.Root
            configured={configured}
            hint={configured ? "arn:stored" : ""}
            name="topic"
            required
          >
            <Field.Root>
              <ProviderCredential.Label>Topic</ProviderCredential.Label>
              <Field.Content>
                <ProviderCredential.TextInput />
              </Field.Content>
            </Field.Root>
          </ProviderCredential.Root>
        </ProviderChoice.Panel>
      </ProviderEnabled.Root>
    </ProviderChoice.Root>
    <ActionForm.Submit>Save</ActionForm.Submit>
  </ActionForm.Root>
);

const submitted = async (action: ReturnType<typeof vi.fn>) => {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(action).toHaveBeenCalled();
  });

  return Object.fromEntries(action.mock.lastCall?.[1] ?? []);
};

const savingAction = () =>
  vi.fn((_state: ActionForm.State, _formData: FormData): ActionForm.State => ({
    message: "Saved.",
    ok: true,
  }));

describe("ProviderCredential", () => {
  it("requires an unstored credential only once the provider is turned on", () => {
    render(<Form action={savingAction()} configured={false} />);

    expect(screen.getByLabelText(/^Topic/u)).toHaveProperty("required", false);

    fireEvent.click(screen.getByRole("checkbox", { name: "Enable" }));

    expect(screen.getByLabelText(/^Topic/u)).toHaveProperty("required", true);
    expect(screen.getByLabelText(/^Token/u)).toHaveProperty("required", true);
  });

  it("keeps what is stored when nothing is changed", async () => {
    const action = savingAction();
    render(<Form action={action} configured />);

    await expect(submitted(action)).resolves.toEqual({
      credential_token_configured: "1",
      credential_token_mode: "keep",
      credential_topic: "arn:stored",
      credential_topic_configured: "1",
      credential_topic_mode: "keep",
      provider: "ses",
    });
  });

  it("posts a new secret, and goes back behind the hint once it is saved", async () => {
    const action = savingAction();
    render(<Form action={action} configured />);

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.change(screen.getByLabelText(/^Token/u), {
      target: { value: "new-token" },
    });

    await expect(submitted(action)).resolves.toMatchObject({
      credential_token: "new-token",
      credential_token_mode: "replace",
    });
    await expect(
      screen.findByRole("button", { name: "Change" })
    ).resolves.toBeTruthy();
    expect(screen.getByLabelText(/^Token/u)).toHaveProperty(
      "value",
      "ab••••yz"
    );
  });

  it("clears a stored value that is not secret once it is emptied", async () => {
    const action = savingAction();
    render(<Form action={action} configured />);

    fireEvent.change(screen.getByLabelText(/^Topic/u), {
      target: { value: "" },
    });

    await expect(submitted(action)).resolves.toMatchObject({
      credential_topic: "",
      credential_topic_mode: "clear",
    });
  });
});

describe("ProviderChoice", () => {
  it("shows the chosen provider's panel, and the notice while the stored credentials are another's", async () => {
    render(<Form action={savingAction()} configured />);

    expect(screen.queryByText("Deletes them")).toBeNull();

    const select = screen.getByRole("combobox");
    fireEvent.click(select);
    fireEvent.keyDown(select, { key: "ArrowDown" });
    fireEvent.keyDown(await screen.findByRole("option", { name: "SendGrid" }), {
      key: "Enter",
    });

    await expect(screen.findByText("Deletes them")).resolves.toBeTruthy();
    expect(screen.queryByLabelText(/^Topic/u)).toBeNull();
  });
});
