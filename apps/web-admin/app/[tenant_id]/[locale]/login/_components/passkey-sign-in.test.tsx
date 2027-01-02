// @vitest-environment jsdom

import * as ActionForm from "@publira/ui-components/action-form";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import type { PasskeyCeremonyStartState } from "#lib/mfa-action-state";

import { PasskeySignIn } from "./passkey-sign-in";

const {
  beginPasskeyLogin,
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  cancelCeremony,
  finishPasskeyLogin,
  startAuthentication,
} = vi.hoisted(() => ({
  beginPasskeyLogin:
    vi.fn<(formData: FormData) => Promise<PasskeyCeremonyStartState>>(),
  browserSupportsWebAuthn: vi.fn<() => boolean>(),
  browserSupportsWebAuthnAutofill: vi.fn<() => Promise<boolean>>(),
  cancelCeremony: vi.fn<() => void>(),
  finishPasskeyLogin:
    vi.fn<(formData: FormData) => Promise<ActionForm.State>>(),
  startAuthentication:
    vi.fn<
      (options: {
        optionsJSON: unknown;
        useBrowserAutofill?: boolean;
      }) => Promise<typeof ASSERTION>
    >(),
}));

// The Actions are `"use server"`, so the module they live in cannot be
// evaluated here at all.
vi.mock("../_lib/passkey-actions", () => ({
  beginPasskeyLoginAction: beginPasskeyLogin,
  finishPasskeyLoginAction: finishPasskeyLogin,
}));

// jsdom has no WebAuthn; the browser's half of the ceremony is what these
// stand in for.
vi.mock("@simplewebauthn/browser", () => ({
  WebAuthnAbortService: { cancelCeremony },
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
}));

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/**
 * What `startAuthentication` rejects with: a `WebAuthnError`, an `Error`
 * carrying the name of the `DOMException` the browser threw.
 */
const webAuthnError = (name: string) =>
  Object.assign(new Error(`The ceremony failed: ${name}`), { name });

const REQUEST_OPTIONS = {
  challenge: "Y2hhbGxlbmdl",
  rpId: "admin.comics.example",
};

const ASSERTION = { id: "credential-id", response: {}, type: "public-key" };

/** Hydrated, since the control reads what the browser supports. */
const renderWithMessages = async (ui: ReactNode) => {
  const view = render(
    <AdminLocaleTestProvider locale="en">{ui}</AdminLocaleTestProvider>
  );

  await act(async () => {
    await Promise.resolve();
  });

  return view;
};

const renderControl = () =>
  renderWithMessages(
    <PasskeySignIn>
      <input name="tenant_id" type="hidden" value={TENANT_ID} />
      <input name="next" type="hidden" value="/series" />
      <ActionForm.Submit>Sign in with a passkey</ActionForm.Submit>
    </PasskeySignIn>
  );

const signInButton = () =>
  screen.getByRole("button", { name: "Sign in with a passkey" });

beforeEach(() => {
  browserSupportsWebAuthn.mockReturnValue(true);
  browserSupportsWebAuthnAutofill.mockResolvedValue(false);
  beginPasskeyLogin.mockResolvedValue({
    message: "",
    ok: true,
    optionsJson: JSON.stringify(REQUEST_OPTIONS),
  });
  startAuthentication.mockResolvedValue(ASSERTION);
  finishPasskeyLogin.mockResolvedValue({
    message: "That passkey was not accepted.",
    ok: false,
  });
});

afterEach(() => {
  cleanup();
});

describe("PasskeySignIn", () => {
  it("offers nothing in a browser without WebAuthn", async () => {
    browserSupportsWebAuthn.mockReturnValue(false);

    await renderControl();

    expect(screen.queryByRole("button")).toBeNull();
    expect(browserSupportsWebAuthnAutofill).not.toHaveBeenCalled();
    expect(beginPasskeyLogin).not.toHaveBeenCalled();
  });

  it("keeps the control's space empty, and no form, in a browser without WebAuthn", async () => {
    browserSupportsWebAuthn.mockReturnValue(false);

    const { container } = await renderControl();

    expect(container.querySelector("form")).toBeNull();
    // jsdom applies no breakpoint, so the space kept from `lg` up is only
    // visible here as the class that declares it.
    expect(container.firstElementChild?.classList).toContain("lg:invisible");
    expect(container.firstElementChild?.textContent).toBe("");
  });

  it("asks for a passkey with the options the server began and finishes with the assertion", async () => {
    await renderControl();
    fireEvent.click(signInButton());

    expect(
      await screen.findByText("That passkey was not accepted.")
    ).toBeDefined();
    expect(beginPasskeyLogin.mock.calls[0]?.[0].get("tenant_id")).toBe(
      TENANT_ID
    );
    expect(startAuthentication).toHaveBeenCalledWith({
      optionsJSON: REQUEST_OPTIONS,
    });
    const finished = finishPasskeyLogin.mock.calls[0]?.[0];
    expect(finished?.get("credential")).toBe(JSON.stringify(ASSERTION));
    expect(finished?.get("next")).toBe("/series");
    expect(finished?.get("tenant_id")).toBe(TENANT_ID);
  });

  it("says why the sign-in could not begin", async () => {
    beginPasskeyLogin.mockResolvedValue({
      message: "Too many requests in a short time.",
      ok: false,
    });

    await renderControl();
    fireEvent.click(signInButton());

    expect(
      await screen.findByText("Too many requests in a short time.")
    ).toBeDefined();
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(finishPasskeyLogin).not.toHaveBeenCalled();
  });

  it("returns to the form when the operator closes the prompt", async () => {
    startAuthentication.mockRejectedValue(webAuthnError("NotAllowedError"));

    await renderControl();
    fireEvent.click(signInButton());

    expect(
      await screen.findByText(
        "The passkey request was cancelled or timed out. Try again, or sign in with your email address and password."
      )
    ).toBeDefined();
    expect(finishPasskeyLogin).not.toHaveBeenCalled();
    expect(signInButton()).toBeDefined();
  });

  it("reports an authenticator that failed apart from a closed prompt", async () => {
    startAuthentication.mockRejectedValue(webAuthnError("SecurityError"));

    await renderControl();
    fireEvent.click(signInButton());

    expect(
      await screen.findByText(
        "Could not sign in with this passkey. Try again, or sign in with your email address and password."
      )
    ).toBeDefined();
    expect(finishPasskeyLogin).not.toHaveBeenCalled();
  });
});

describe("PasskeySignIn in the autofill", () => {
  it("offers the passkeys in the autofill and finishes with the one the operator picks", async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);

    await renderControl();

    expect(
      await screen.findByText("That passkey was not accepted.")
    ).toBeDefined();
    expect(beginPasskeyLogin).toHaveBeenCalledTimes(1);
    expect(beginPasskeyLogin.mock.calls[0]?.[0].get("tenant_id")).toBe(
      TENANT_ID
    );
    expect(startAuthentication).toHaveBeenCalledWith({
      optionsJSON: REQUEST_OPTIONS,
      useBrowserAutofill: true,
    });
    const finished = finishPasskeyLogin.mock.calls[0]?.[0];
    expect(finished?.get("credential")).toBe(JSON.stringify(ASSERTION));
    expect(finished?.get("next")).toBe("/series");
  });

  it("starts no autofill request once the button has asked for a passkey", async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);

    const { promise: autofillStarted, resolve: startAutofill } =
      Promise.withResolvers<PasskeyCeremonyStartState>();

    beginPasskeyLogin.mockReturnValueOnce(autofillStarted);

    await renderControl();
    await waitFor(() => {
      expect(beginPasskeyLogin).toHaveBeenCalledTimes(1);
    });
    fireEvent.click(signInButton());
    expect(
      await screen.findByText("That passkey was not accepted.")
    ).toBeDefined();

    startAutofill({
      message: "",
      ok: true,
      optionsJson: JSON.stringify(REQUEST_OPTIONS),
    });
    await autofillStarted;

    expect(startAuthentication).toHaveBeenCalledTimes(1);
    expect(startAuthentication).toHaveBeenCalledWith({
      optionsJSON: REQUEST_OPTIONS,
    });
  });

  it("starts no autofill request once another form of the page was submitted", async () => {
    const { promise: autofillSupported, resolve: reportAutofill } =
      Promise.withResolvers<boolean>();

    browserSupportsWebAuthnAutofill.mockReturnValue(autofillSupported);

    await renderWithMessages(
      <>
        <form aria-label="Password" />
        <PasskeySignIn>
          <ActionForm.Submit>Sign in with a passkey</ActionForm.Submit>
        </PasskeySignIn>
      </>
    );
    fireEvent.submit(screen.getByRole("form", { name: "Password" }));

    await act(async () => {
      reportAutofill(true);
      await autofillSupported;
    });

    expect(beginPasskeyLogin).not.toHaveBeenCalled();
  });

  it("leaves the form untouched when the autofill request is stopped", async () => {
    browserSupportsWebAuthnAutofill.mockResolvedValue(true);
    startAuthentication.mockRejectedValue(webAuthnError("AbortError"));

    await renderControl();

    await waitFor(() => {
      expect(startAuthentication).toHaveBeenCalledTimes(1);
    });
    expect(finishPasskeyLogin).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("asks for nothing where the browser has no passkey autofill", async () => {
    await renderControl();

    await waitFor(() => {
      expect(browserSupportsWebAuthnAutofill).toHaveBeenCalled();
    });
    expect(beginPasskeyLogin).not.toHaveBeenCalled();
    expect(signInButton()).toBeDefined();
  });

  it("stops offering the passkeys once the control is gone", async () => {
    const { unmount } = await renderControl();

    unmount();

    expect(cancelCeremony).toHaveBeenCalled();
  });
});
