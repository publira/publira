import {
  mfaCodeFormSchema,
  passkeyCredentialFormSchema,
} from "#lib/auth-input";
import type { PlatformMfaConfirmation } from "#lib/mfa";

/**
 * What a form holding an `MfaConfirmationField` proves the operator with: the
 * code typed into it, or, when that was left empty, the assertion
 * `usePasskeyConfirmation` had one of their passkeys make. A form for an
 * operator with no factor yet carries neither, and the API asks for none.
 */
export const parseConfirmation = (
  formData: FormData
): PlatformMfaConfirmation => {
  const code = mfaCodeFormSchema.safeParse(formData.get("confirmation_code"));

  const credential = passkeyCredentialFormSchema.safeParse(
    formData.get("confirmation_credential")
  );

  return {
    code: code.success ? code.data : "",
    passkeyCredentialJson: credential.success ? credential.data : "",
  };
};
