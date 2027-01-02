"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toQrCodePath } from "@publira/ui-components/qr-code";
import { updateTag } from "next/cache";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import {
  mfaCodeFormSchema,
  passkeyCredentialFormSchema,
  passkeyNameFormSchema,
} from "#lib/auth-input";
import { withPlatformSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { requiredTrimmedString } from "#lib/form-schemas";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import {
  beginPlatformPasskeyRegistration,
  confirmPlatformMfaEnrollment,
  deletePlatformPasskey,
  disablePlatformMfa,
  finishPlatformPasskeyRegistration,
  PLATFORM_MFA_STATUS_CACHE_TAG,
  regeneratePlatformMfaRecoveryCodes,
  renamePlatformPasskey,
  startPlatformMfaEnrollment,
} from "#lib/mfa";
import type {
  MfaEnrollmentConfirmState,
  MfaEnrollmentStartState,
  MfaRecoveryCodesState,
  PasskeyCeremonyStartState,
  PasskeyRegistrationState,
} from "#lib/mfa-action-state";

import { parseConfirmation } from "./mfa-confirmation";

/**
 * The operator's own second factors, managed from their account settings.
 *
 * These carry a session rather than a challenge token: the operator is
 * already signed in, and the code or passkey it presents proves the factor
 * rather than the operator. `withPlatformSessionReauth` is what turns a session the
 * API has since rejected into the sign-in redirect — a refused *proof* never
 * reaches it, because `lib/mfa.ts` classifies that as a form message
 * first.
 *
 * Every call that presents a code or a passkey is recorded in the audit log, a
 * refused one included, so the audit log's tag is cleared whatever the call came
 * to, as the other audited Actions do.
 */

/** Clear the reads an MFA call that presented a proof may have changed. */
const clearMfaReads = (): void => {
  updateTag(PLATFORM_MFA_STATUS_CACHE_TAG);
  updateTag(platformAuditLogsCacheTag);
};

/**
 * The passkey a row's form names. A form that names none did not come from
 * the list, so it is answered as a passkey that is not there.
 */
const parsePasskeyForm = async (
  formData: FormData,
  locale: Locale
): Promise<{ id: string } | { message: string }> => {
  const t = await getMessagesFor(locale);
  const notFound = t("platform.settings.mfa.validation.passkey_not_found");

  const id = requiredTrimmedString(notFound).safeParse(
    formData.get("passkey_id")
  );

  if (!id.success) {
    return { message: notFound };
  }

  return { id: id.data };
};

const parseCode = async (
  formData: FormData,
  locale: Locale
): Promise<{ code: string } | { message: string }> => {
  const t = await getMessagesFor(locale);
  const code = mfaCodeFormSchema.safeParse(formData.get("code"));

  if (!code.success) {
    return { message: t("platform.auth.mfa.validation.code_required") };
  }

  return { code: code.data };
};

export const startAccountMfaEnrollmentAction = async (
  _prevState: MfaEnrollmentStartState,
  formData: FormData
): Promise<MfaEnrollmentStartState> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const result = await withPlatformSessionReauth(() =>
    startPlatformMfaEnrollment("", locale, parseConfirmation(formData))
  );

  clearMfaReads();

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return {
    message: "",
    ok: true,
    qr: toQrCodePath(result.otpauthUri),
    secret: result.secret,
  };
};

export const confirmAccountMfaEnrollmentAction = async (
  _prevState: MfaEnrollmentConfirmState,
  formData: FormData
): Promise<MfaEnrollmentConfirmState> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, input] = await Promise.all([
    getMessagesFor(locale),
    parseCode(formData, locale),
  ]);

  if ("message" in input) {
    return { message: input.message, ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    confirmPlatformMfaEnrollment("", input.code, locale)
  );

  clearMfaReads();

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The session that authorized this call is the session it keeps; only a
  // challenge enrollment issues one, so nothing here changes who is signed in.
  return {
    message: t("platform.settings.mfa.enabled_done"),
    ok: true,
    recoveryCodes: result.recoveryCodes,
    signedIn: true,
  };
};

export const regenerateAccountMfaRecoveryCodesAction = async (
  _prevState: MfaRecoveryCodesState,
  formData: FormData
): Promise<MfaRecoveryCodesState> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, input] = await Promise.all([
    getMessagesFor(locale),
    parseCode(formData, locale),
  ]);

  if ("message" in input) {
    return { message: input.message, ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    regeneratePlatformMfaRecoveryCodes({ code: input.code }, locale)
  );

  clearMfaReads();

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return {
    message: t("platform.settings.mfa.regenerate_done"),
    ok: true,
    recoveryCodes: result.recoveryCodes,
  };
};

/**
 * Replace the recovery codes with the assertion the browser made, answering
 * the new batch for the card to show once, as the code's regeneration does.
 */
export const regenerateAccountMfaRecoveryCodesWithPasskeyAction = async (
  formData: FormData
): Promise<MfaRecoveryCodesState> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const t = await getMessagesFor(locale);

  // A submission without a credential did not come from the ceremony, so it
  // is reported the way a ceremony that failed in the browser is.
  const credential = passkeyCredentialFormSchema.safeParse(
    formData.get("credential")
  );

  if (!credential.success) {
    return { message: t("platform.auth.mfa.passkey_failed"), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    regeneratePlatformMfaRecoveryCodes(
      { passkeyCredentialJson: credential.data },
      locale
    )
  );

  clearMfaReads();

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return {
    message: t("platform.settings.mfa.regenerate_done"),
    ok: true,
    recoveryCodes: result.recoveryCodes,
  };
};

export const disableAccountMfaAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, input] = await Promise.all([
    getMessagesFor(locale),
    parseCode(formData, locale),
  ]);

  if ("message" in input) {
    return { message: input.message, ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    disablePlatformMfa(input.code, locale)
  );

  clearMfaReads();

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The answer names what was removed and nothing about what is left: the
  // card's status line, read again, is what says whether a passkey keeps
  // multi-factor authentication on.
  return {
    message: t("platform.settings.mfa.disable_done"),
    ok: true,
  };
};

/**
 * The first half of adding a passkey from the account settings. The browser
 * creates the credential with what this answers and hands it to
 * {@link finishAccountPasskeyRegistrationAction}.
 */
export const beginAccountPasskeyRegistrationAction =
  async (): Promise<PasskeyCeremonyStartState> => {
    await assertSameOrigin();
    const locale = await getPlatformLocale();

    const result = await withPlatformSessionReauth(() =>
      beginPlatformPasskeyRegistration("", locale)
    );

    if (!result.ok) {
      return { message: result.message, ok: false };
    }

    return { message: "", ok: true, optionsJson: result.optionsJson };
  };

/**
 * Store the passkey the browser created. An operator's first factor
 * brings their recovery codes, answered here for the card to show once, as an
 * authenticator's enrollment does.
 */
export const finishAccountPasskeyRegistrationAction = async (
  formData: FormData
): Promise<PasskeyRegistrationState> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const t = await getMessagesFor(locale);

  // A submission without a credential did not come from the ceremony, so it
  // is reported the way a ceremony that failed in the browser is.
  const credential = passkeyCredentialFormSchema.safeParse(
    formData.get("credential")
  );

  if (!credential.success) {
    return { message: t("platform.auth.mfa.passkey_failed"), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    finishPlatformPasskeyRegistration(
      "",
      credential.data,
      locale,
      parseConfirmation(formData)
    )
  );

  clearMfaReads();

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return {
    message: t("platform.settings.mfa.passkey_added"),
    ok: true,
    passkeyId: result.passkeyId,
    recoveryCodes: result.recoveryCodes,
  };
};

export const renameAccountPasskeyAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, input, nameSchema] = await Promise.all([
    getMessagesFor(locale),
    parsePasskeyForm(formData, locale),
    passkeyNameFormSchema(locale),
  ]);

  if ("message" in input) {
    return { message: input.message, ok: false };
  }

  const name = nameSchema.safeParse(formData.get("name"));

  if (!name.success) {
    return {
      message: name.error.issues[0]?.message ?? "",
      ok: false,
    };
  }

  const result = await withPlatformSessionReauth(() =>
    renamePlatformPasskey(input.id, name.data, locale)
  );

  clearMfaReads();

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return { message: t("platform.settings.mfa.passkey_named"), ok: true };
};

export const deleteAccountPasskeyAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, input] = await Promise.all([
    getMessagesFor(locale),
    parsePasskeyForm(formData, locale),
  ]);

  if ("message" in input) {
    return { message: input.message, ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    deletePlatformPasskey(input.id, parseConfirmation(formData), locale)
  );

  clearMfaReads();

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return { message: t("platform.settings.mfa.passkey_removed"), ok: true };
};
