// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
  StartAuthenticationOpts,
  StartRegistrationOpts,
} from "@simplewebauthn/browser";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Activity } from "react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformMessagesTestProvider } from "#components/platform-messages-test-provider";
import type { PlatformMfaStatus } from "#lib/mfa";
import type {
  MfaEnrollmentConfirmState,
  MfaEnrollmentStartState,
  MfaRecoveryCodesState,
  PasskeyCeremonyStartState,
  PasskeyRegistrationState,
} from "#lib/mfa-action-state";

import { MfaSettingsCard } from "./mfa-settings-card";

const {
  beginConfirmation,
  beginPasskey,
  confirm,
  deletePasskey,
  disable,
  finishPasskey,
  regenerate,
  regenerateWithPasskey,
  renamePasskey,
  start,
  startAuthentication,
  startRegistration,
} = vi.hoisted(() => ({
  beginConfirmation: vi.fn<() => Promise<PasskeyCeremonyStartState>>(),
  beginPasskey: vi.fn<() => Promise<PasskeyCeremonyStartState>>(),
  confirm:
    vi.fn<
      (
        previousState: MfaEnrollmentConfirmState,
        formData: FormData
      ) => Promise<MfaEnrollmentConfirmState>
    >(),
  deletePasskey:
    vi.fn<
      (
        previousState: ActionForm.State,
        formData: FormData
      ) => Promise<ActionForm.State>
    >(),
  disable:
    vi.fn<
      (
        previousState: ActionForm.State,
        formData: FormData
      ) => Promise<ActionForm.State>
    >(),
  finishPasskey:
    vi.fn<(formData: FormData) => Promise<PasskeyRegistrationState>>(),
  regenerate:
    vi.fn<
      (
        previousState: MfaRecoveryCodesState,
        formData: FormData
      ) => Promise<MfaRecoveryCodesState>
    >(),
  regenerateWithPasskey:
    vi.fn<(formData: FormData) => Promise<MfaRecoveryCodesState>>(),
  renamePasskey:
    vi.fn<
      (
        previousState: ActionForm.State,
        formData: FormData
      ) => Promise<ActionForm.State>
    >(),
  start:
    vi.fn<
      (
        previousState: MfaEnrollmentStartState,
        formData: FormData
      ) => Promise<MfaEnrollmentStartState>
    >(),
  startAuthentication:
    vi.fn<
      (
        options: StartAuthenticationOpts
      ) => Promise<Pick<AuthenticationResponseJSON, "id">>
    >(),
  startRegistration:
    vi.fn<
      (
        options: StartRegistrationOpts
      ) => Promise<Pick<RegistrationResponseJSON, "id">>
    >(),
}));

// The Actions are `"use server"`, so the module they live in cannot be
// evaluated here at all.
vi.mock("../_lib/mfa-actions", () => ({
  beginAccountPasskeyRegistrationAction: beginPasskey,
  confirmAccountMfaEnrollmentAction: confirm,
  deleteAccountPasskeyAction: deletePasskey,
  disableAccountMfaAction: disable,
  finishAccountPasskeyRegistrationAction: finishPasskey,
  regenerateAccountMfaRecoveryCodesAction: regenerate,
  regenerateAccountMfaRecoveryCodesWithPasskeyAction: regenerateWithPasskey,
  renameAccountPasskeyAction: renamePasskey,
  startAccountMfaEnrollmentAction: start,
}));

vi.mock("#lib/passkey-confirmation-actions", () => ({
  beginPasskeyConfirmationAction: beginConfirmation,
}));

// jsdom has no WebAuthn; the browser's half of the ceremony is what these
// stand in for.
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication,
  startRegistration,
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

// Both resolve an attribute on the server; here they only have to put the
// field and the secret on the screen the way the real ones do.
vi.mock("#components/mfa-code-field", () => ({
  MfaCodeField: () => (
    <label>
      Verification code
      <input name="code" />
    </label>
  ),
}));

vi.mock("#components/mfa-enrollment-secret", async () => {
  const MfaEnrollment = await import("#components/mfa-enrollment");

  return { MfaEnrollmentSecret: MfaEnrollment.SecretText };
});

const disabled: PlatformMfaStatus = {
  enabled: false,
  passkeys: [],
  remainingRecoveryCodes: 0,
  required: false,
};

const enabled: PlatformMfaStatus = {
  enabled: true,
  passkeys: [],
  remainingRecoveryCodes: 10,
  required: false,
};

const laptopPasskey = {
  createdAt: "2026-10-01T09:30:00Z",
  id: "PASSKEY00001",
  lastUsedAt: "",
  name: "Work laptop",
};

const passkeyOnly: PlatformMfaStatus = {
  enabled: false,
  passkeys: [laptopPasskey],
  remainingRecoveryCodes: 10,
  required: true,
};

const both: PlatformMfaStatus = { ...enabled, passkeys: [laptopPasskey] };

const Card = ({ status }: { status: PlatformMfaStatus }) => (
  <MfaSettingsCard locale="en" status={status} timeZone="UTC" />
);

/** The ceremony words its failures from the client catalog. */
const Providers = ({ children }: { children: ReactNode }) => (
  <PlatformMessagesTestProvider locale="en">
    {children}
  </PlatformMessagesTestProvider>
);

const renderCard = (status: PlatformMfaStatus) =>
  render(<Card status={status} />, { wrapper: Providers });

/**
 * How long a case waits for something to reach the screen: the card's content
 * behind its `Suspense` boundaries, or what a mocked Action returned. Both land
 * well inside the 1000ms `findBy*` default on an idle machine, but not on a
 * runner busy with the whole `Test / TypeScript` job, where a wait has been
 * seen to take longer than that.
 */
const onScreen = { timeout: 5000 };

/**
 * The longest case waits on the screen five times, so a case is given room for
 * every one of those waits to use its whole budget.
 */
const caseTimeout = 5 * onScreen.timeout;

// The button is waited for rather than read straight after `render`: until the
// boundaries around its label resolve, the button has no name to find it by.
const formOf = async (buttonName: string) => {
  const button = await screen.findByRole(
    "button",
    { name: buttonName },
    onScreen
  );

  const form = button.closest("form");

  if (!form) {
    throw new Error(`${buttonName} is not inside a form`);
  }

  return within(form);
};

const submitCode = async (buttonName: string, code: string) => {
  const form = await formOf(buttonName);
  fireEvent.change(form.getByLabelText("Verification code"), {
    target: { value: code },
  });
  fireEvent.click(form.getByRole("button", { name: buttonName }));
};

/**
 * Waits for the submission `buttonName` made to settle, which is when its
 * button reads that name again instead of the wording it has while busy.
 *
 * The card reports what a change did from inside the submission, so the
 * answer can be on screen while the form is still busy. The next step a case
 * takes waits for this, as an operator's next click would come after it.
 */
const settled = async (buttonName: string) => {
  await screen.findByRole("button", { name: buttonName }, onScreen);
};

/**
 * Hands the card the status the page would render next, as it does once an
 * Action has changed the factor.
 *
 * The card reports what a change did before that change's submission has
 * finished settling, so the case can get here while the form is still busy,
 * and the update then suspends until the submission settles. Rendered inside
 * an `act` that is not awaited, that update never reaches the screen however
 * long the case waits for it; an awaited `act` sees it through.
 */
const rerenderCard = async (
  rerender: (ui: ReactNode) => void,
  ui: ReactNode
) => {
  await act(() => {
    rerender(ui);
  });
};

/**
 * Has the confirmation an account with a factor is asked for answered by one
 * of its passkeys, as the browser does when the confirmation field is left
 * empty.
 */
const confirmWithPasskey = () => {
  beginConfirmation.mockResolvedValue({
    message: "",
    ok: true,
    optionsJson: '{"challenge":"Y29uZmlybQ"}',
  });
  startAuthentication.mockResolvedValue({ id: "confirmation" });
};

afterEach(() => {
  cleanup();
});

describe("MfaSettingsCard", { timeout: caseTimeout }, () => {
  // Confirming the enrollment turns the factor on, and the card that comes
  // back holds the enabled forms instead; the codes are shown only now.
  it("keeps the recovery codes an enrollment issued once the card turns to the enabled forms", async () => {
    start.mockResolvedValue({
      message: "",
      ok: true,
      qr: { path: "M0 0h1v1H0z", size: 21 },
      secret: "JBSWY3DPEHPK3PXP",
    });
    confirm.mockResolvedValue({
      message: "Multi-factor authentication is now on.",
      ok: true,
      recoveryCodes: ["AAAAA-BBBBB", "CCCCC-DDDDD"],
      signedIn: true,
    });

    const { rerender } = renderCard(disabled);

    fireEvent.click(
      await screen.findByRole("button", { name: "Set up" }, onScreen)
    );
    expect(
      await screen.findByText("JBSWY3DPEHPK3PXP", {}, onScreen)
    ).toBeDefined();

    await submitCode("Turn on multi-factor authentication", "123456");
    expect(await screen.findByText("AAAAA-BBBBB", {}, onScreen)).toBeDefined();

    const submitted = confirm.mock.calls[0]?.[1];
    expect(submitted?.get("code")).toBe("123456");

    await rerenderCard(rerender, <Card status={enabled} />);

    expect(
      await screen.findByRole("button", { name: "Regenerate" }, onScreen)
    ).toBeDefined();
    expect(
      screen.getByText("Multi-factor authentication is now on.")
    ).toBeDefined();
    expect(screen.getByText("AAAAA-BBBBB")).toBeDefined();
    expect(screen.getByText("CCCCC-DDDDD")).toBeDefined();
  });

  // The secret exists only in this render, so a refused code must leave it and
  // the field on screen for the operator to try again rather than start over.
  it("keeps the secret and the code on screen when the confirmation is refused", async () => {
    start.mockResolvedValue({
      message: "",
      ok: true,
      qr: { path: "M0 0h1v1H0z", size: 21 },
      secret: "JBSWY3DPEHPK3PXP",
    });
    confirm.mockResolvedValue({
      message: "The code is incorrect.",
      ok: false,
    });

    renderCard(disabled);

    fireEvent.click(
      await screen.findByRole("button", { name: "Set up" }, onScreen)
    );
    expect(
      await screen.findByText("JBSWY3DPEHPK3PXP", {}, onScreen)
    ).toBeDefined();

    await submitCode("Turn on multi-factor authentication", "000000");
    expect(
      await screen.findByText("The code is incorrect.", {}, onScreen)
    ).toBeDefined();
    await settled("Turn on multi-factor authentication");

    const form = await formOf("Turn on multi-factor authentication");
    expect(form.getByText("The code is incorrect.")).toBeDefined();
    expect(form.getByText("JBSWY3DPEHPK3PXP")).toBeDefined();
    expect(
      form.getByLabelText<HTMLInputElement>("Verification code").value
    ).toBe("000000");
    expect(screen.queryByRole("button", { name: "Set up" })).toBeNull();
    expect(screen.queryByText("Recovery codes")).toBeNull();
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("keeps the factor's forms and the code on screen when turning it off is refused", async () => {
    disable.mockResolvedValue({
      message: "The code is incorrect.",
      ok: false,
    });

    renderCard(enabled);

    await submitCode("Turn off", "000000");
    expect(
      await screen.findByText("The code is incorrect.", {}, onScreen)
    ).toBeDefined();
    await settled("Turn off");

    const form = await formOf("Turn off");
    expect(form.getByText("The code is incorrect.")).toBeDefined();
    expect(
      form.getByLabelText<HTMLInputElement>("Verification code").value
    ).toBe("000000");
    expect(screen.getByRole("button", { name: "Regenerate" })).toBeDefined();
    expect(
      screen.queryByText("Multi-factor authentication has been turned off.")
    ).toBeNull();
  });

  it("keeps the codes a regeneration issued when a later one is refused", async () => {
    regenerate
      .mockResolvedValueOnce({
        message: "New recovery codes have been issued.",
        ok: true,
        recoveryCodes: ["EEEEE-FFFFF"],
      })
      .mockResolvedValueOnce({ message: "The code is incorrect.", ok: false });

    renderCard(enabled);

    await submitCode("Regenerate", "123456");
    expect(await screen.findByText("EEEEE-FFFFF", {}, onScreen)).toBeDefined();

    await submitCode("Regenerate", "000000");
    expect(
      await screen.findByText("The code is incorrect.", {}, onScreen)
    ).toBeDefined();
    expect(screen.getByText("EEEEE-FFFFF")).toBeDefined();
    expect(
      screen.getByText("New recovery codes have been issued.")
    ).toBeDefined();
  });

  // The router keeps a page it leaves inside a hidden Activity and shows it
  // again on Back, which must not bring the codes back with it.
  it("drops the codes when the page is hidden and shown again", async () => {
    regenerate.mockResolvedValue({
      message: "New recovery codes have been issued.",
      ok: true,
      recoveryCodes: ["EEEEE-FFFFF"],
    });

    const { rerender } = render(
      <Activity mode="visible">
        <Card status={enabled} />
      </Activity>,
      { wrapper: Providers }
    );

    await submitCode("Regenerate", "123456");
    expect(await screen.findByText("EEEEE-FFFFF", {}, onScreen)).toBeDefined();
    await settled("Regenerate");

    await rerenderCard(
      rerender,
      <Activity mode="hidden">
        <Card status={enabled} />
      </Activity>
    );
    await rerenderCard(
      rerender,
      <Activity mode="visible">
        <Card status={enabled} />
      </Activity>
    );

    expect(
      await screen.findByRole("button", { name: "Regenerate" }, onScreen)
    ).toBeDefined();
    expect(screen.queryByText("EEEEE-FFFFF")).toBeNull();
    expect(
      screen.queryByText("New recovery codes have been issued.")
    ).toBeNull();
  });

  it("drops the codes once the factor is turned off", async () => {
    regenerate.mockResolvedValue({
      message: "New recovery codes have been issued.",
      ok: true,
      recoveryCodes: ["EEEEE-FFFFF"],
    });
    disable.mockResolvedValue({
      message: "Multi-factor authentication has been turned off.",
      ok: true,
    });

    const { rerender } = renderCard(enabled);

    await submitCode("Regenerate", "123456");
    expect(await screen.findByText("EEEEE-FFFFF", {}, onScreen)).toBeDefined();
    await settled("Regenerate");

    await submitCode("Turn off", "654321");
    expect(
      await screen.findByText(
        "Multi-factor authentication has been turned off.",
        {},
        onScreen
      )
    ).toBeDefined();

    await rerenderCard(rerender, <Card status={disabled} />);

    expect(
      await screen.findByRole("button", { name: "Set up" }, onScreen)
    ).toBeDefined();
    expect(
      screen.getByText("Multi-factor authentication has been turned off.")
    ).toBeDefined();
    expect(screen.queryByText("EEEEE-FFFFF")).toBeNull();
  });
  it("says which factors an account holds and lists its passkeys", async () => {
    renderCard(passkeyOnly);

    expect(
      await screen.findByText(
        "Multi-factor authentication is on with a passkey.",
        {},
        onScreen
      )
    ).toBeDefined();
    expect(screen.getByText("10 recovery codes left")).toBeDefined();
    expect(screen.getByText("Work laptop")).toBeDefined();
    expect(screen.getByText(/^Added Oct 1, 2026/u)).toBeDefined();
    expect(screen.getByText(/· Not used yet$/u)).toBeDefined();
    // The authenticator app is still there to set up beside the passkey.
    expect(screen.getByRole("button", { name: "Set up" })).toBeDefined();
  });

  it("says so when both factors are on, and that turning off leaves the passkeys", async () => {
    renderCard(both);

    expect(
      await screen.findByText(
        "Multi-factor authentication is on with an authenticator app and a passkey.",
        {},
        onScreen
      )
    ).toBeDefined();
    expect(
      screen.getByText(
        "Removes the authenticator app; your passkeys keep multi-factor authentication on. Enter the current code from your authenticator app, or one of your recovery codes."
      )
    ).toBeDefined();
  });

  it("offers no turning off while the authenticator app is the last factor the platform requires", async () => {
    renderCard({ ...enabled, required: true });

    expect(
      await screen.findByText(
        "This platform requires multi-factor authentication for every operator, so the authenticator app cannot be turned off while it is your only second factor. Add a passkey first.",
        {},
        onScreen
      )
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
  });

  it("offers turning off a required authenticator app beside a passkey", async () => {
    renderCard({ ...both, required: true });

    expect(
      await screen.findByRole("button", { name: "Turn off" }, onScreen)
    ).toBeDefined();
    expect(
      screen.queryByText(
        "This platform requires multi-factor authentication for every operator, so the authenticator app cannot be turned off while it is your only second factor. Add a passkey first."
      )
    ).toBeNull();
  });

  // The first passkey of an account with no factor brings the recovery codes,
  // which are shown once as an enrollment's are, and the passkey is named
  // after the browser has created it.
  it("shows the codes a first passkey brought and then asks for its name", async () => {
    beginPasskey.mockResolvedValue({
      message: "",
      ok: true,
      optionsJson: '{"challenge":"Y2hhbGxlbmdl"}',
    });
    startRegistration.mockResolvedValue({ id: "credential" });
    finishPasskey.mockResolvedValue({
      message: "The passkey has been added.",
      ok: true,
      passkeyId: "PASSKEY00002",
      recoveryCodes: ["AAAAA-BBBBB"],
    });
    renamePasskey.mockResolvedValue({
      message: "The passkey's name has been saved.",
      ok: true,
    });

    const { rerender } = renderCard(disabled);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a passkey" }, onScreen)
    );

    expect(await screen.findByText("AAAAA-BBBBB", {}, onScreen)).toBeDefined();
    expect(screen.getByText("The passkey has been added.")).toBeDefined();
    expect(finishPasskey.mock.calls[0]?.[0].get("credential")).toBe(
      '{"id":"credential"}'
    );
    // The account held no factor, so there was nothing to confirm with.
    expect(beginConfirmation).not.toHaveBeenCalled();
    expect(
      finishPasskey.mock.calls[0]?.[0].get("confirmation_code")
    ).toBeNull();

    await rerenderCard(
      rerender,
      <Card status={{ ...passkeyOnly, required: false }} />
    );

    const name = await screen.findByLabelText("Name", {}, onScreen);
    fireEvent.change(name, { target: { value: "Phone" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByRole("button", { name: "Add a passkey" }, onScreen)
    ).toBeDefined();
    const named = renamePasskey.mock.calls[0]?.[1];
    expect(named?.get("passkey_id")).toBe("PASSKEY00002");
    expect(named?.get("name")).toBe("Phone");
    // Naming is not a change that issues codes, so the batch stays.
    expect(screen.getByText("AAAAA-BBBBB")).toBeDefined();
  });

  it("leaves the codes alone when a later passkey brings none", async () => {
    confirmWithPasskey();
    beginPasskey.mockResolvedValue({
      message: "",
      ok: true,
      optionsJson: "{}",
    });
    startRegistration.mockResolvedValue({ id: "credential" });
    finishPasskey.mockResolvedValue({
      message: "The passkey has been added.",
      ok: true,
      passkeyId: "PASSKEY00002",
      recoveryCodes: [],
    });

    renderCard(both);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a passkey" }, onScreen)
    );

    expect(
      await screen.findByText("The passkey has been added.", {}, onScreen)
    ).toBeDefined();
    expect(screen.queryByText("Recovery codes")).toBeNull();
    // The confirmation field was left empty, so a passkey the account holds
    // confirmed the addition before the new one was created.
    expect(startAuthentication).toHaveBeenCalledWith({
      optionsJSON: { challenge: "Y29uZmlybQ" },
    });
    expect(
      finishPasskey.mock.calls[0]?.[0].get("confirmation_credential")
    ).toBe('{"id":"confirmation"}');
    fireEvent.click(await screen.findByRole("button", { name: "Skip" }));
    expect(
      await screen.findByRole("button", { name: "Add a passkey" }, onScreen)
    ).toBeDefined();
    expect(renamePasskey).not.toHaveBeenCalled();
  });

  it("reports a prompt the operator closed on the add form", async () => {
    beginPasskey.mockResolvedValue({
      message: "",
      ok: true,
      optionsJson: "{}",
    });
    startRegistration.mockRejectedValue(
      Object.assign(new Error("closed"), { name: "NotAllowedError" })
    );

    renderCard(disabled);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a passkey" }, onScreen)
    );

    expect(
      await screen.findByText(
        "The passkey request was cancelled or timed out. Try again.",
        {},
        onScreen
      )
    ).toBeDefined();
    expect(finishPasskey).not.toHaveBeenCalled();
  });

  // The batch on screen is the only plaintext copy. A second passkey issues
  // none and removing one of two leaves the first batch valid, so both keep
  // it; once the status read again says no factor is left, the codes went
  // with the last one on the server and must not stay on screen to be saved.
  it("keeps the codes a first passkey brought until the last factor is gone", async () => {
    confirmWithPasskey();
    beginPasskey.mockResolvedValue({
      message: "",
      ok: true,
      optionsJson: "{}",
    });
    startRegistration.mockResolvedValue({ id: "credential" });
    finishPasskey
      .mockResolvedValueOnce({
        message: "The passkey has been added.",
        ok: true,
        passkeyId: "PASSKEY00001",
        recoveryCodes: ["AAAAA-BBBBB"],
      })
      .mockResolvedValueOnce({
        message: "The passkey has been added.",
        ok: true,
        passkeyId: "PASSKEY00002",
        recoveryCodes: [],
      });
    deletePasskey.mockResolvedValue({
      message: "The passkey has been removed.",
      ok: true,
    });
    const phonePasskey = { ...laptopPasskey, id: "PASSKEY00002", name: "" };

    const twoPasskeys: PlatformMfaStatus = {
      ...passkeyOnly,
      passkeys: [laptopPasskey, phonePasskey],
      required: false,
    };

    const { rerender } = renderCard(disabled);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a passkey" }, onScreen)
    );
    expect(await screen.findByText("AAAAA-BBBBB", {}, onScreen)).toBeDefined();
    await rerenderCard(
      rerender,
      <Card status={{ ...passkeyOnly, required: false }} />
    );
    fireEvent.click(await screen.findByRole("button", { name: "Skip" }));

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a passkey" }, onScreen)
    );
    await waitFor(() => {
      expect(finishPasskey).toHaveBeenCalledTimes(2);
    });
    await rerenderCard(rerender, <Card status={twoPasskeys} />);
    expect(screen.getByText("AAAAA-BBBBB")).toBeDefined();

    const rows = await screen.findAllByRole("listitem", {}, onScreen);

    const unnamed = rows.find((row) =>
      row.textContent?.includes("Unnamed passkey")
    );

    if (!unnamed) {
      throw new Error("the unnamed passkey is not listed");
    }

    const phoneRow = within(unnamed);

    fireEvent.click(phoneRow.getByRole("button", { name: "Remove" }));
    fireEvent.click(
      await within(await screen.findByRole("alertdialog")).findByRole(
        "button",
        { name: "Remove" }
      )
    );
    expect(
      await screen.findByText("The passkey has been removed.", {}, onScreen)
    ).toBeDefined();
    await rerenderCard(
      rerender,
      <Card status={{ ...passkeyOnly, required: false }} />
    );
    expect(screen.getByText("AAAAA-BBBBB")).toBeDefined();

    await rerenderCard(rerender, <Card status={disabled} />);
    expect(
      await screen.findByText("The passkey has been removed.", {}, onScreen)
    ).toBeDefined();
    expect(screen.queryByText("AAAAA-BBBBB")).toBeNull();
  });

  // The API refuses the last factor of an account the platform requires one
  // of, and the row that is still on screen is where that is said.
  it("asks before removing a passkey and shows a refusal next to it", async () => {
    const refusal =
      "This is the last second factor on your account, and this platform requires multi-factor authentication for every operator. Add another passkey or set up an authenticator app before removing it.";

    confirmWithPasskey();
    deletePasskey.mockResolvedValue({ message: refusal, ok: false });

    renderCard(passkeyOnly);

    fireEvent.click(
      await screen.findByRole("button", { name: "Remove" }, onScreen)
    );
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("Remove this passkey?")).toBeDefined();
    fireEvent.click(await dialog.findByRole("button", { name: "Remove" }));

    expect(await screen.findByText(refusal, {}, onScreen)).toBeDefined();
    const removed = deletePasskey.mock.calls[0]?.[1];
    expect(removed?.get("passkey_id")).toBe("PASSKEY00001");
    expect(removed?.get("confirmation_credential")).toBe(
      '{"id":"confirmation"}'
    );
  });

  // A code typed into the confirmation field is the confirmation, and no
  // passkey is asked for one.
  it("confirms a passkey added beside an authenticator app with a typed code", async () => {
    beginPasskey.mockResolvedValue({
      message: "",
      ok: true,
      optionsJson: "{}",
    });
    startRegistration.mockResolvedValue({ id: "credential" });
    finishPasskey.mockResolvedValue({
      message: "The passkey has been added.",
      ok: true,
      passkeyId: "PASSKEY00002",
      recoveryCodes: [],
    });

    renderCard(enabled);

    const form = await formOf("Add a passkey");
    // The field is required here, so its label carries the mark that says so.
    fireEvent.change(form.getByLabelText(/^Verification code/u), {
      target: { value: "123456" },
    });
    fireEvent.click(form.getByRole("button", { name: "Add a passkey" }));

    expect(
      await screen.findByText("The passkey has been added.", {}, onScreen)
    ).toBeDefined();
    expect(beginConfirmation).not.toHaveBeenCalled();
    expect(finishPasskey.mock.calls[0]?.[0].get("confirmation_code")).toBe(
      "123456"
    );
  });

  // Setting up the authenticator app beside a passkey is confirmed with it.
  it("confirms setting up an authenticator app beside a passkey", async () => {
    confirmWithPasskey();
    start.mockResolvedValue({
      message: "",
      ok: true,
      qr: { path: "M0 0h1v1H0z", size: 21 },
      secret: "JBSWY3DPEHPK3PXP",
    });

    renderCard(passkeyOnly);

    fireEvent.click(
      await screen.findByRole("button", { name: "Set up" }, onScreen)
    );

    expect(
      await screen.findByText("JBSWY3DPEHPK3PXP", {}, onScreen)
    ).toBeDefined();
    expect(start.mock.calls[0]?.[1].get("confirmation_credential")).toBe(
      '{"id":"confirmation"}'
    );
  });

  it("starts nothing when the confirming prompt is closed", async () => {
    beginConfirmation.mockResolvedValue({
      message: "",
      ok: true,
      optionsJson: "{}",
    });
    startAuthentication.mockRejectedValue(
      Object.assign(new Error("closed"), { name: "NotAllowedError" })
    );

    renderCard(passkeyOnly);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add a passkey" }, onScreen)
    );

    expect(
      await screen.findByText(
        "The passkey request was cancelled or timed out. Try again.",
        {},
        onScreen
      )
    ).toBeDefined();
    expect(beginPasskey).not.toHaveBeenCalled();
    expect(finishPasskey).not.toHaveBeenCalled();
  });
  // With no authenticator app to give a code, a passkey is what replaces the
  // recovery codes, and the batch it issues is shown once as a code's is.
  it("regenerates the codes with a passkey when there is no authenticator app", async () => {
    beginConfirmation.mockResolvedValue({
      message: "",
      ok: true,
      optionsJson: '{"challenge":"Y2hhbGxlbmdl"}',
    });
    startAuthentication.mockResolvedValue({ id: "credential" });
    regenerateWithPasskey.mockResolvedValue({
      message: "New recovery codes have been issued.",
      ok: true,
      recoveryCodes: ["GGGGG-HHHHH"],
    });

    renderCard(passkeyOnly);

    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Regenerate with a passkey" },
        onScreen
      )
    );

    expect(await screen.findByText("GGGGG-HHHHH", {}, onScreen)).toBeDefined();
    expect(
      screen.getByText("New recovery codes have been issued.")
    ).toBeDefined();
    expect(startAuthentication).toHaveBeenCalledWith({
      optionsJSON: { challenge: "Y2hhbGxlbmdl" },
    });
    expect(regenerateWithPasskey.mock.calls[0]?.[0].get("credential")).toBe(
      '{"id":"credential"}'
    );
    // The code's form is for the authenticator app, which this account lacks.
    expect(screen.queryByRole("button", { name: "Regenerate" })).toBeNull();
  });

  it("issues no codes for an assertion the API refused", async () => {
    beginConfirmation.mockResolvedValue({
      message: "",
      ok: true,
      optionsJson: "{}",
    });
    startAuthentication.mockResolvedValue({ id: "credential" });
    regenerateWithPasskey.mockResolvedValue({
      message:
        "That passkey was not accepted. Use a passkey registered to this account.",
      ok: false,
    });

    renderCard(passkeyOnly);

    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Regenerate with a passkey" },
        onScreen
      )
    );

    expect(
      await screen.findByText(
        "That passkey was not accepted. Use a passkey registered to this account.",
        {},
        onScreen
      )
    ).toBeDefined();
    expect(screen.queryByText("Recovery codes")).toBeNull();
    expect(
      screen.queryByText("New recovery codes have been issued.")
    ).toBeNull();
  });

  it("asks nothing of the API for a prompt the operator closed", async () => {
    beginConfirmation.mockResolvedValue({
      message: "",
      ok: true,
      optionsJson: "{}",
    });
    startAuthentication.mockRejectedValue(
      Object.assign(new Error("closed"), { name: "NotAllowedError" })
    );

    renderCard(passkeyOnly);

    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Regenerate with a passkey" },
        onScreen
      )
    );

    expect(
      await screen.findByText(
        "The passkey request was cancelled or timed out. Try again.",
        {},
        onScreen
      )
    ).toBeDefined();
    expect(regenerateWithPasskey).not.toHaveBeenCalled();
  });

  it("leaves the regeneration to the code once an authenticator app is set up", async () => {
    renderCard(both);

    expect(
      await screen.findByRole("button", { name: "Regenerate" }, onScreen)
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Regenerate with a passkey" })
    ).toBeNull();
  });

  // A server that cannot use passkeys answers none to show, and the
  // authenticator app is all there is to manage.
  it("leaves the passkeys out when the console cannot use them", async () => {
    renderCard({ ...enabled, passkeys: null, required: true });

    expect(
      await screen.findByText(
        "Multi-factor authentication cannot be turned off while this platform requires it.",
        {},
        onScreen
      )
    ).toBeDefined();
    expect(screen.queryByText("Passkeys")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a passkey" })).toBeNull();
  });

  // The API still counts passkeys it cannot ask for, so setting up the
  // authenticator app beside them takes a recovery code.
  it("asks for a recovery code to set up the app beside passkeys it cannot use", async () => {
    start.mockResolvedValue({ message: "Refused.", ok: false });

    renderCard({ ...passkeyOnly, passkeys: null });

    const form = await formOf("Set up");
    fireEvent.change(form.getByLabelText(/^Recovery code/u), {
      target: { value: "ABCDE-FGHJK" },
    });
    fireEvent.click(form.getByRole("button", { name: "Set up" }));

    expect(await screen.findByText("Refused.", {}, onScreen)).toBeDefined();
    expect(beginConfirmation).not.toHaveBeenCalled();
    expect(start.mock.calls[0]?.[1].get("confirmation_code")).toBe(
      "ABCDE-FGHJK"
    );
  });
});
