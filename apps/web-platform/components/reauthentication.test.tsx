// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import * as ActionForm from "@publira/ui-components/action-form";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReauthenticationRequiredState } from "#lib/reauthentication";
import { REAUTHENTICATION_CHANNEL } from "#lib/reauthentication-channel";
import type { ReauthenticationReport } from "#lib/reauthentication-channel";

import en from "../../../locales/en.json";
import * as Reauthentication from "./reauthentication";

const { reauthenticate, startReauthentication } = vi.hoisted(() => ({
  reauthenticate:
    vi.fn<
      (
        previousState: ActionForm.State,
        formData: FormData
      ) => Promise<ActionForm.State>
    >(),
  startReauthentication:
    vi.fn<
      (provider: string) => Promise<{ attempt: string; url: string } | null>
    >(),
}));

// The Actions are `"use server"`, so the module they live in cannot be
// evaluated here at all.
vi.mock("#lib/reauthentication-actions", () => ({
  reauthenticateAction: reauthenticate,
  startReauthenticationAction: startReauthentication,
}));

vi.mock("#components/client-message", () => ({
  ClientMessage: ({
    message,
    values,
  }: {
    message: MessageKey<typeof en>;
    values?: MessageValues;
  }) => bindMessages(en, "en")(message, values),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const refusal = (
  proof: Partial<ReauthenticationRequiredState["reauthentication"]> = {}
): ReauthenticationRequiredState => ({
  message: "Confirm it's you to make this change.",
  ok: false,
  reauthentication: {
    authenticator: false,
    password: true,
    providers: [],
    ...proof,
  },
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
    const save = renderRefusedForm(refusal({ authenticator: true }));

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

/** The window `window.open` answers with, `null` when the browser blocks it. */
const stubPopup = (opened = true) => {
  const popup = { close: vi.fn(), location: { replace: vi.fn() } };
  vi.stubGlobal("open", () => (opened ? popup : null));

  return popup;
};

/** What the window reports once the callback has sent it back. */
const report = (message: ReauthenticationReport) => {
  const channel = new BroadcastChannel(REAUTHENTICATION_CHANNEL);
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no origin
  channel.postMessage(message);
  channel.close();
};

const openProviderDialog = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("dialog", { name: "Confirm it's you" });
  fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
};

describe("confirming with a linked provider", () => {
  it("signs in in a window of its own, and sends the form again once it reports back", async () => {
    startReauthentication.mockResolvedValueOnce({
      attempt: "attempt-1",
      url: "https://accounts.google.com/authorize",
    });
    const popup = stubPopup();
    const save = renderRefusedForm(refusal({ providers: ["google"] }));

    await openProviderDialog();
    await waitFor(() => {
      expect(popup.location.replace).toHaveBeenCalledWith(
        "https://accounts.google.com/authorize"
      );
    });

    // Another tab's dialog, whose change this operator has not agreed to send.
    report({ attempt: "attempt-of-another-tab", outcome: "confirmed" });
    report({ attempt: "attempt-1", outcome: "confirmed" });

    await waitFor(() => {
      expect(save).toHaveBeenCalledTimes(2);
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(reauthenticate).not.toHaveBeenCalled();
  });

  it("says a sign-in to another account did not confirm the operator", async () => {
    startReauthentication.mockResolvedValueOnce({
      attempt: "attempt-1",
      url: "https://accounts.google.com/authorize",
    });
    const popup = stubPopup();
    const save = renderRefusedForm(refusal({ providers: ["google"] }));

    await openProviderDialog();
    await waitFor(() => {
      expect(popup.location.replace).toHaveBeenCalled();
    });
    report({ attempt: "attempt-1", outcome: "unconfirmed" });

    await screen.findByText(
      "That is not the Google account linked to yours. Sign in with the linked account."
    );
    expect(save).toHaveBeenCalledOnce();
  });

  it("says when the browser blocked the window", async () => {
    stubPopup(false);
    renderRefusedForm(refusal({ providers: ["google"] }));

    await openProviderDialog();

    await screen.findByText(
      "Your browser blocked the window. Allow pop-ups for this site, then try again."
    );
    expect(startReauthentication).not.toHaveBeenCalled();
  });

  it("closes the window again when the provider cannot be signed in to", async () => {
    startReauthentication.mockResolvedValueOnce(null);
    const popup = stubPopup();
    renderRefusedForm(refusal({ providers: ["google"] }));

    await openProviderDialog();

    await screen.findByText(
      "Signing in with Google is not available right now."
    );
    expect(popup.close).toHaveBeenCalledOnce();
  });

  it("shows no message before the operator has signed in to anything", async () => {
    renderRefusedForm(refusal({ providers: ["google"] }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Confirm it's you",
    });

    for (const region of within(dialog).getAllByRole("status")) {
      expect(region.childElementCount).toBe(0);
    }
  });

  it("asks an operator without a password or an authenticator for neither", async () => {
    renderRefusedForm(refusal({ password: false, providers: ["google"] }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("dialog", { name: "Confirm it's you" });

    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Continue with Google" })
    ).toBeTruthy();
  });

  it("tells an operator with no proof left how to get one", async () => {
    renderRefusedForm(refusal({ password: false }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText(/there is no way to confirm it's you/u);
  });
});
