// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import * as ActionForm from "@publira/ui-components/action-form";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReauthenticationRequiredState } from "#lib/reauthentication";

import en from "../../../locales/en.json";
import * as Reauthentication from "./reauthentication";

const { reauthenticate } = vi.hoisted(() => ({
  reauthenticate:
    vi.fn<
      (
        previousState: ActionForm.State,
        formData: FormData
      ) => Promise<ActionForm.State>
    >(),
}));

// The Action is `"use server"`, so the module it lives in cannot be evaluated
// here at all.
vi.mock("#lib/reauthentication-actions", () => ({
  reauthenticateAction: reauthenticate,
}));

vi.mock("#components/client-message", () => ({
  ClientMessage: ({ message }: { message: MessageKey<typeof en> }) =>
    bindMessages(en, "en")(message),
}));

afterEach(() => {
  cleanup();
});

const refusal = (authenticator = false): ReauthenticationRequiredState => ({
  message: "Confirm it's you to make this change.",
  ok: false,
  reauthentication: { authenticator },
});

type FormAction = (
  previousState: ActionForm.State,
  formData: FormData
) => Promise<ActionForm.State>;

/**
 * A form whose Action the API refuses once for want of a re-authentication,
 * and takes once it has had one.
 */
const renderRefusedForm = (first: ReauthenticationRequiredState) => {
  const save = vi
    .fn<FormAction>()
    .mockResolvedValueOnce(first)
    .mockResolvedValue({ message: "Saved.", ok: true });

  render(
    <Reauthentication.Root>
      <ActionForm.Root action={save}>
        <Reauthentication.Request />
        <input aria-label="Tenant name" defaultValue="Comics" name="name" />
        <ActionForm.Submit>Save</ActionForm.Submit>
      </ActionForm.Root>
    </Reauthentication.Root>
  );

  return save;
};

describe("Reauthentication", () => {
  it("asks for the password when the API refuses the form, then sends the form again", async () => {
    reauthenticate.mockResolvedValueOnce({ message: "", ok: true });
    const save = renderRefusedForm(refusal());

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Confirm it's you",
    });

    expect(
      screen.queryByLabelText("Or a code from your authenticator app")
    ).toBeNull();

    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(2);
    });
    expect(reauthenticate.mock.calls[0]?.[1].get("password")).toBe(
      "correct horse"
    );
    // What was typed into the refused form goes out again as it was.
    expect(save.mock.calls[1]?.[1].get("name")).toBe("Comics");
    await waitFor(() => {
      expect(dialog.isConnected).toBe(false);
    });
  });

  // Deleting a tenant asks for its name in a dialog that closes on
  // submission, so the field is gone by the time the operator has confirmed
  // it's them.
  it("sends the refused submission again with a field that has unmounted since", async () => {
    reauthenticate.mockResolvedValueOnce({ message: "", ok: true });

    const remove = vi
      .fn<FormAction>()
      .mockResolvedValueOnce(refusal())
      .mockResolvedValue({ message: "Deleted.", ok: true });

    const DeleteForm = ({ dialogOpen }: { dialogOpen: boolean }) => (
      <Reauthentication.Root>
        <ActionForm.Root action={remove} id="delete-form">
          <Reauthentication.Request />
          {dialogOpen
            ? createPortal(
                <>
                  <input
                    aria-label="Tenant name"
                    defaultValue="Comics"
                    form="delete-form"
                    name="tenant_name_confirmation"
                  />
                  <ActionForm.Submit form="delete-form">
                    Delete
                  </ActionForm.Submit>
                </>,
                document.body
              )
            : null}
        </ActionForm.Root>
      </Reauthentication.Root>
    );

    const { rerender } = render(<DeleteForm dialogOpen />);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByRole("dialog", { name: "Confirm it's you" });
    rerender(<DeleteForm dialogOpen={false} />);

    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => {
      expect(remove).toHaveBeenCalledTimes(2);
    });
    expect(remove.mock.calls[1]?.[1].get("tenant_name_confirmation")).toBe(
      "Comics"
    );
  });

  it("keeps the dialog open on a refused password, and leaves the form unsent", async () => {
    reauthenticate.mockResolvedValueOnce({
      fieldErrors: { password: "The password is not correct." },
      message: "The password is not correct.",
      ok: false,
    });
    const save = renderRefusedForm(refusal());

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("dialog", { name: "Confirm it's you" });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    const refusals = await screen.findAllByText("The password is not correct.");
    expect(refusals.length).toBeGreaterThan(0);
    expect(save).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("dialog", { name: "Confirm it's you" })
    ).toBeTruthy();
  });

  it("offers a code to an operator who holds an authenticator", async () => {
    reauthenticate.mockResolvedValueOnce({ message: "", ok: true });
    const save = renderRefusedForm(refusal(true));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("dialog", { name: "Confirm it's you" });
    fireEvent.change(
      screen.getByLabelText("Or a code from your authenticator app"),
      { target: { value: "123456" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(2);
    });
    expect(reauthenticate.mock.calls[0]?.[1].get("code")).toBe("123456");
  });
});
