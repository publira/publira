"use client";

import type * as ActionForm from "@publira/ui-components/action-form";
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import type { PublicKeyCredentialJSON } from "@simplewebauthn/browser";

import { useClientMessages } from "#components/client-message";
import type { PasskeyCeremonyStartState } from "#lib/mfa-action-state";
import { beginPasskeyConfirmationAction } from "#lib/passkey-confirmation-actions";

export interface PasskeyFailure {
  ok: false;
  message: string;
}

type CeremonyOutcome = { ok: true; credential: string } | PasskeyFailure;

/**
 * What a form running a ceremony holds: its Action's state, or the failure of
 * the browser's half, which never reached the Action.
 */
type CeremonyFormState<State extends ActionForm.Result | null> =
  | State
  | PasskeyFailure
  | null;

/**
 * Whether the browser's half of a ceremony ended with the operator closing its
 * prompt. Browsers answer a prompt that timed out with the same
 * `NotAllowedError`, so this holds for that one as well.
 */
export const isPasskeyPromptClosed = (cause: unknown): boolean =>
  cause instanceof Error &&
  (cause.name === "NotAllowedError" || cause.name === "AbortError");

/**
 * What to tell the operator when the browser's half of a ceremony failed.
 *
 * `InvalidStateError` is an authenticator that already holds a credential the
 * registration excluded. Anything else — a relying party ID the page's origin
 * does not match, an authenticator that broke — has nothing the operator can do
 * about it here but try again or use another factor instead.
 */
const useCeremonyFailureMessage = () => {
  const t = useClientMessages();

  return (cause: unknown): string => {
    if (isPasskeyPromptClosed(cause)) {
      return t("platform.auth.mfa.errors.passkey_cancelled");
    }

    if (cause instanceof Error && cause.name === "InvalidStateError") {
      return t("platform.auth.mfa.errors.passkey_already_registered");
    }

    return t("platform.auth.mfa.passkey_failed");
  };
};

/**
 * Run the browser's half of a ceremony with the options the API began it
 * with, answering the credential as the JSON the API parses.
 */
const useRunCeremony = () => {
  const ceremonyFailureMessage = useCeremonyFailureMessage();

  return async (
    ceremony: (optionsJson: string) => Promise<PublicKeyCredentialJSON>,
    optionsJson: string
  ): Promise<CeremonyOutcome> => {
    try {
      const credential = await ceremony(optionsJson);

      return { credential: JSON.stringify(credential), ok: true };
    } catch (error) {
      return { message: ceremonyFailureMessage(error), ok: false };
    }
  };
};

/**
 * Begin a ceremony on the server, run it in the browser, and hand the result
 * to `finish` as the form's `credential` field.
 *
 * A browser with no WebAuthn is turned away before anything is begun, so it
 * opens no ceremony it could never finish. A failure of the browser's half,
 * and a refusal the Actions classify, come back as the form's message rather
 * than a throw, so the screen's other factor stays one click away. An RPC
 * failure the Actions cannot classify is rethrown to the error boundary, as it
 * is everywhere else, and a redirect from either Action is not a failure — it
 * is how a spent challenge or a lost session goes back to `/login` and a
 * finished sign-in goes on — so both are left to propagate.
 */
export const usePasskeyCeremony = <State extends ActionForm.Result | null>(
  begin: (formData: FormData) => Promise<PasskeyCeremonyStartState>,
  ceremony: (optionsJson: string) => Promise<PublicKeyCredentialJSON>,
  finish: (formData: FormData) => Promise<State>
) => {
  const t = useClientMessages();
  const runCeremony = useRunCeremony();

  return async (
    _previousState: CeremonyFormState<State>,
    formData: FormData
  ): Promise<State | PasskeyFailure> => {
    if (!browserSupportsWebAuthn()) {
      return {
        message: t("platform.auth.mfa.errors.passkey_unsupported"),
        ok: false,
      };
    }

    const started = await begin(formData);

    if (!started.ok) {
      return started;
    }

    const outcome = await runCeremony(ceremony, started.optionsJson);

    if (!outcome.ok) {
      return outcome;
    }

    formData.set("credential", outcome.credential);

    return finish(formData);
  };
};

/** The browser's half of answering with a passkey the operator holds. */
export const authenticatePasskey = (optionsJson: string) =>
  startAuthentication({ optionsJSON: JSON.parse(optionsJson) });

/** The browser's half of creating a passkey for the operator. */
export const registerPasskey = (optionsJson: string) =>
  startRegistration({ optionsJSON: JSON.parse(optionsJson) });

/**
 * An Action `usePasskeyConfirmation` can wrap: one that may be handed the
 * failure of the confirmation's own ceremony as its previous state.
 */
export type PasskeyConfirmedAction<State extends ActionForm.Result | null> = (
  previousState: CeremonyFormState<State>,
  formData: FormData
) => Promise<CeremonyFormState<State>>;

/**
 * Wrap `action` so that one of the operator's passkeys proves who they are when
 * the form asks for it, and hand the assertion to `action` as
 * `confirmation_credential`.
 *
 * The form asks for it with its `confirmation_passkey` field, and takes that
 * back with a code typed into its `confirmation_code` field; either way the
 * form then goes to `action` as it was submitted. The assertion is made before
 * `action` runs, so a change that runs a ceremony of its own, such as adding a
 * passkey, asks for the confirmation first and has the passkey created second.
 */
export const usePasskeyConfirmation = <State extends ActionForm.Result | null>(
  action: PasskeyConfirmedAction<State>
) => {
  const t = useClientMessages();
  const runCeremony = useRunCeremony();

  return async (
    previousState: CeremonyFormState<State>,
    formData: FormData
  ): Promise<CeremonyFormState<State>> => {
    const typed =
      (formData.get("confirmation_code")?.toString().trim() ?? "") !== "";

    if (typed || formData.get("confirmation_passkey") !== "true") {
      return action(previousState, formData);
    }

    if (!browserSupportsWebAuthn()) {
      return {
        message: t("platform.auth.mfa.errors.passkey_unsupported"),
        ok: false,
      };
    }

    const started = await beginPasskeyConfirmationAction();

    if (!started.ok) {
      return started;
    }

    const outcome = await runCeremony(authenticatePasskey, started.optionsJson);

    if (!outcome.ok) {
      return outcome;
    }

    formData.set("confirmation_credential", outcome.credential);

    return action(previousState, formData);
  };
};
