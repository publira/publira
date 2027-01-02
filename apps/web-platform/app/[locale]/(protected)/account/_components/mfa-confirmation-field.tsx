import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import type { PlatformMfaStatus } from "#lib/mfa";

/** What the signed-in operator can prove a factor they already hold with. */
export interface MfaConfirmationFactors {
  authenticator: boolean;
  passkey: boolean;
  /**
   * They hold passkeys this console cannot ask for, so only a recovery code is
   * left. The API still counts such a passkey as a factor.
   */
  recoveryCodeOnly: boolean;
}

/**
 * The factors `status` shows the operator to hold. Recovery codes left with no
 * authenticator app are those of passkeys the server could not list.
 */
export const confirmationFactorsOf = ({
  enabled,
  passkeys,
  remainingRecoveryCodes,
}: PlatformMfaStatus): MfaConfirmationFactors => ({
  authenticator: enabled,
  passkey: passkeys !== null && passkeys.length > 0,
  recoveryCodeOnly: !enabled && passkeys === null && remainingRecoveryCodes > 0,
});

/** Whether the operator holds any second factor at all. */
export const hasSecondFactor = ({
  authenticator,
  passkey,
  recoveryCodeOnly,
}: MfaConfirmationFactors): boolean =>
  authenticator || passkey || recoveryCodeOnly;

interface MfaConfirmationFieldProps {
  factors: MfaConfirmationFactors;
  /** The form the field joins from a dialog's portal. */
  form?: string;
}

const MfaConfirmationHelp = ({
  factors,
}: Pick<MfaConfirmationFieldProps, "factors">) => {
  if (factors.authenticator && factors.passkey) {
    return (
      <Message message="platform.settings.mfa.confirmation_help_totp_or_passkey" />
    );
  }

  if (factors.authenticator) {
    return <Message message="platform.settings.mfa.confirmation_help_totp" />;
  }

  if (factors.recoveryCodeOnly) {
    return (
      <Message message="platform.settings.mfa.confirmation_help_recovery" />
    );
  }

  return <Message message="platform.settings.mfa.confirmation_help_passkey" />;
};

/**
 * The proof of an existing factor a form asks for before it adds a factor or
 * removes one: a code from the authenticator app, or a recovery code, typed in,
 * or, when the operator holds a passkey and the field is left empty, an
 * assertion `usePasskeyConfirmation` has one of them make. An operator who
 * holds no factor yet adds their first without one, so the field renders
 * nothing for them.
 */
export const MfaConfirmationField = ({
  factors,
  form,
}: MfaConfirmationFieldProps) => {
  if (!hasSecondFactor(factors)) {
    return null;
  }

  return (
    <ActionForm.Fieldset>
      {factors.passkey ? (
        <input
          form={form}
          name="confirmation_passkey"
          type="hidden"
          value="true"
        />
      ) : null}
      <Field.Root>
        <Field.Label required={!factors.passkey}>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            {factors.authenticator ? (
              <Message message="platform.auth.mfa.code_label" />
            ) : (
              <Message message="platform.auth.mfa.recovery_code_label" />
            )}
          </Suspense>
        </Field.Label>
        <Field.Content>
          <Input
            autoComplete="one-time-code"
            form={form}
            // A recovery code carries letters and a separator, so the numeric
            // keypad would get in its way here.
            inputMode="text"
            name="confirmation_code"
            // A passkey confirms the change when the field is left empty.
            required={!factors.passkey}
            type="text"
          />
          <Field.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
              <MfaConfirmationHelp factors={factors} />
            </Suspense>
          </Field.Description>
        </Field.Content>
      </Field.Root>
    </ActionForm.Fieldset>
  );
};
