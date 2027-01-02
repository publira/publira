"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  WebAuthnAbortService,
} from "@simplewebauthn/browser";
import type { ReactNode } from "react";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { useClientMessages } from "#components/client-message";
import { isPasskeyPromptClosed } from "#lib/passkey-prompt";

import {
  beginPasskeyLoginAction,
  finishPasskeyLoginAction,
} from "../_lib/actions";
import type { PasskeyLoginState } from "../_lib/passkey-login-state";

/** The field the assertion reaches {@link finishPasskeyLoginAction} in. */
const CREDENTIAL_FIELD = "credential";

/** Whether a browser has WebAuthn does not change while a page is open. */
const subscribeToNothing = () => () => {
  // No teardown: there is no subscription to end.
};

/** The server cannot tell, so the control first renders as if it had none. */
const supportedOnServer = () => false;

const PasskeySignInForm = ({ children }: { children: ReactNode }) => {
  const t = useClientMessages();
  const credentialRef = useRef<HTMLInputElement>(null);

  // A submission that already carries an assertion is the one autofill made
  // below; any other is the button, which asks for one first.
  const signIn = async (
    _previousState: PasskeyLoginState,
    formData: FormData
  ): Promise<PasskeyLoginState> => {
    if (formData.get(CREDENTIAL_FIELD)) {
      return finishPasskeyLoginAction(formData);
    }

    const started = await beginPasskeyLoginAction(formData);

    if (!started.ok) {
      return started;
    }

    try {
      const credential = await startAuthentication({
        optionsJSON: JSON.parse(started.optionsJson),
      });

      formData.set(CREDENTIAL_FIELD, JSON.stringify(credential));
    } catch (error) {
      // Anything but a closed prompt — a relying party ID the page's origin does
      // not match, an authenticator that broke — has nothing the reader can do
      // about it here but try again or use their password.
      return {
        message: isPasskeyPromptClosed(error)
          ? t("storefront.auth.errors.passkey_cancelled")
          : t("storefront.auth.passkey_failed"),
        ok: false,
      };
    }

    return finishPasskeyLoginAction(formData);
  };

  // Offer the reader's passkeys in the autofill of the email field, which
  // carries the `webauthn` token, for as long as the page is open. The prompt
  // only opens when the reader picks a passkey there, and the assertion is then
  // submitted through the form, so it finishes, and fails, as the button does.
  // The button cancels this request when it asks for one of its own. Anything
  // that stops it is left unreported: the reader has not asked for anything
  // yet, and the button is still there to ask with.
  //
  // None is started once any form of the page has been submitted. Started after
  // the button, it would cancel the request the reader asked for. Started after
  // a password, its Action waits for the sign-in and is then posted to the page
  // the reader landed on, which has no such Action. A refused password redirects
  // back here, which mounts this anew and offers the passkeys again.
  useEffect(() => {
    const field = credentialRef.current;
    const form = field?.form;

    if (!field || !form) {
      return;
    }

    const cleanup = new AbortController();

    let submitted = false;

    // Captured, so it is set before React runs the form's Action.
    document.addEventListener(
      "submit",
      () => {
        submitted = true;
      },
      { capture: true, signal: cleanup.signal }
    );

    const offering = () => !(cleanup.signal.aborted || submitted);

    const offerInAutofill = async () => {
      if (!(await browserSupportsWebAuthnAutofill()) || !offering()) {
        return;
      }

      const started = await beginPasskeyLoginAction(new FormData(form));

      if (!offering() || !started.ok) {
        return;
      }

      const credential = await startAuthentication({
        optionsJSON: JSON.parse(started.optionsJson),
        useBrowserAutofill: true,
      });

      if (cleanup.signal.aborted) {
        return;
      }

      field.value = JSON.stringify(credential);
      form.requestSubmit();
      field.value = "";
    };

    const offerUntilStopped = async () => {
      try {
        await offerInAutofill();
      } catch {
        // Left unreported, as above.
      }
    };

    offerUntilStopped();

    return () => {
      cleanup.abort();
      WebAuthnAbortService.cancelCeremony();
    };
  }, []);

  return (
    <ActionForm.Root action={signIn} showSuccess={false}>
      <input name={CREDENTIAL_FIELD} ref={credentialRef} type="hidden" />
      {children}
    </ActionForm.Root>
  );
};

/**
 * The control's space, empty, from `lg` up, where `AuthScreen.Main` centres
 * the form: a control that added its height there as the page hydrates would
 * move every button above it, and a press under way on one of them would end
 * off the button and be lost. A narrower screen is not centred, so what
 * appears at the end moves nothing above it.
 */
const PasskeySignInSpace = () => (
  <div className="hidden lg:invisible lg:grid">
    <SkeletonButton className="w-full" />
  </div>
);

/**
 * Signs a reader in with a passkey alone, from the button among `children`
 * and from the autofill of the email field. A browser without WebAuthn is
 * offered neither, and the password form beside it is untouched either way.
 */
export const PasskeySignIn = ({ children }: { children: ReactNode }) => {
  const supported = useSyncExternalStore(
    subscribeToNothing,
    browserSupportsWebAuthn,
    supportedOnServer
  );

  return supported ? (
    <PasskeySignInForm>{children}</PasskeySignInForm>
  ) : (
    <PasskeySignInSpace />
  );
};
