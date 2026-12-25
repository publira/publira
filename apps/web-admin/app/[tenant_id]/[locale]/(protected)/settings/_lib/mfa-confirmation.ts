import {
  mfaCodeFormSchema,
  passkeyCredentialFormSchema,
} from "#lib/auth-input";
import type { AdminMfaConfirmation } from "#lib/mfa";

/**
 * What a form holding an `MfaConfirmationField` proves the account with: the code typed into its confirmation field, or, when that was
 * left empty, the assertion `usePasskeyConfirmation` had one of the account's
 * passkeys make in the browser. A form for an account with no factor yet
 * carries neither, and the API asks for none.
 */
export const parseConfirmation = (formData: FormData): AdminMfaConfirmation => {
  const code = mfaCodeFormSchema.safeParse(formData.get("confirmation_code"));

  const credential = passkeyCredentialFormSchema.safeParse(
    formData.get("confirmation_credential")
  );

  return {
    code: code.success ? code.data : "",
    passkeyCredentialJson: credential.success ? credential.data : "",
  };
};
