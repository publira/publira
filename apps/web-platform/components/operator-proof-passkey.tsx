"use client";

import { Button } from "@publira/ui-components/button";
import { useRef } from "react";
import { useFormStatus } from "react-dom";

import { ClientMessage } from "#components/client-message";

/**
 * Has one of the operator's passkeys prove who they are, in place of what
 * `OperatorProofFields` asks for, and submits the surrounding
 * `OperatorProofForm` with it.
 *
 * It is not a submit button: as the first one in the form it would be what
 * Enter in the password field presses.
 */
export const OperatorProofPasskey = () => {
  const { pending } = useFormStatus();
  const askRef = useRef<HTMLInputElement>(null);

  const handleClick = () => {
    const ask = askRef.current;

    if (!ask) {
      return;
    }

    // The form is read before `requestSubmit` returns, so the field is set for
    // this submission alone.
    ask.value = "true";
    ask.form?.requestSubmit();
    ask.value = "";
  };

  return (
    <>
      <input name="confirmation_passkey" ref={askRef} type="hidden" />
      <Button
        className="w-full"
        disabled={pending}
        onClick={handleClick}
        type="button"
        variant="outline"
      >
        <ClientMessage message="platform.reauthentication.use_passkey" />
      </Button>
    </>
  );
};
