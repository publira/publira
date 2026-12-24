// @vitest-environment jsdom

import { cleanup, fireEvent, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithClientMessages } from "#lib/render-with-client-messages";

import { DeleteAccountModal } from "./delete-account-modal";

vi.mock("#lib/use-tenant-id", () => ({
  useTenantId: () => "TENANT001",
}));

vi.mock("#components/locale-field", () => ({
  LocaleField: () => <input name="locale" type="hidden" value="en" />,
}));

// The Actions are `"use server"`, so the modules they live in cannot be
// evaluated here at all.
vi.mock("#lib/social-sign-in-actions", () => ({
  startSocialSignInAction: vi.fn(),
}));

vi.mock("./_lib/actions", () => ({
  deleteAccountWithPasskeyAction: vi.fn(),
}));

vi.mock("./_lib/passkey-confirmation-actions", () => ({
  beginPasskeyConfirmationAction: vi.fn(),
}));

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(),
}));

afterEach(cleanup);

const renderModal = (
  props: Partial<ComponentProps<typeof DeleteAccountModal>> = {}
) =>
  renderWithClientMessages(
    <DeleteAccountModal
      canConfirmWithApple={false}
      canConfirmWithGoogle={false}
      canConfirmWithMicrosoft={false}
      canConfirmWithPasskey={false}
      deleteAction={vi.fn()}
      hasPassword
      {...props}
    >
      <p>Your reading records are deleted.</p>
    </DeleteAccountModal>
  );

const trigger = () => screen.getByRole("button", { name: "Delete account" });

const openDialog = async () => {
  // jsdom does not focus a clicked button, as a browser does.
  trigger().focus();
  fireEvent.click(trigger());

  const dialog = await screen.findByRole("dialog", {
    name: "Confirm account deletion",
  });

  await vi.waitFor(() => {
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  return dialog;
};

const expectClosedOntoTrigger = async () => {
  await vi.waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });
};

describe("DeleteAccountModal", () => {
  it("moves focus into the dialog and hides the page behind it", async () => {
    await renderModal();

    const button = trigger();
    const dialog = await openDialog();

    expect(dialog.textContent).toContain("Your reading records are deleted.");
    expect(button.closest("[aria-hidden='true'], [inert]")).not.toBeNull();
  });

  it("closes on Escape and gives focus back to the trigger", async () => {
    await renderModal();
    await openDialog();

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });

    await expectClosedOntoTrigger();
  });

  it("closes on Cancel and gives focus back to the trigger", async () => {
    await renderModal();
    await openDialog();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await expectClosedOntoTrigger();
  });

  it("offers an account without a password its passkey and linked providers", async () => {
    await renderModal({
      canConfirmWithApple: true,
      canConfirmWithGoogle: true,
      canConfirmWithMicrosoft: true,
      canConfirmWithPasskey: true,
      hasPassword: false,
    });
    await openDialog();

    expect(screen.queryByLabelText("Current password")).toBeNull();
    expect(
      screen
        .getAllByRole("button", { name: /^Confirm with/u })
        .map((button) => button.textContent)
    ).toEqual([
      "Confirm with a passkey",
      "Confirm with Apple",
      "Confirm with Google",
      "Confirm with Microsoft",
    ]);
  });
});
