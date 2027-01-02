"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import type { ReactNode } from "react";

import {
  authenticatePasskey,
  usePasskeyCeremony,
} from "#components/passkey-ceremony";
import type { MfaRecoveryCodesState } from "#lib/mfa-action-state";
import { beginPasskeyConfirmationAction } from "#lib/passkey-confirmation-actions";

import { regenerateAccountMfaRecoveryCodesWithPasskeyAction } from "../_lib/mfa-actions";

/**
 * Replaces the recovery codes once one of the operator's passkeys has
 * answered, for an operator with no authenticator app to give a code. The new
 * batch comes back in the answer, which `MfaSettingsOutcome.Report` among the
 * children hands to the card.
 */
export const PasskeyRegenerateForm = ({
  children,
}: {
  children: ReactNode;
}) => {
  const regenerate = usePasskeyCeremony<MfaRecoveryCodesState>(
    beginPasskeyConfirmationAction,
    authenticatePasskey,
    regenerateAccountMfaRecoveryCodesWithPasskeyAction
  );

  return (
    <ActionForm.Root
      action={regenerate}
      className="grid gap-3"
      showSuccess={false}
    >
      {children}
    </ActionForm.Root>
  );
};
