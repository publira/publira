"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import type { ReactNode } from "react";

import { usePasskeyConfirmation } from "#components/passkey-ceremony";
import type { PasskeyFailure } from "#components/passkey-ceremony";

/**
 * A form that asks the operator to prove who they are, whose `action` reads the
 * proof with `parseTypedProof`. An `OperatorProofPasskey` among the children
 * has one of the operator's passkeys make the proof before `action` runs.
 */
export const OperatorProofForm = ({
  action,
  children,
  className,
}: {
  action: (
    previousState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  children: ReactNode;
  className?: string;
}) => {
  const confirmed = usePasskeyConfirmation<ActionForm.State>(action);

  return (
    <ActionForm.Root<ActionForm.Result | PasskeyFailure>
      action={confirmed}
      className={className}
      showSuccess={false}
    >
      {children}
    </ActionForm.Root>
  );
};
