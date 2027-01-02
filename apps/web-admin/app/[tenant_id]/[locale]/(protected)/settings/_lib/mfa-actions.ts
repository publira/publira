"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toQrCodePath } from "@publira/ui-components/qr-code";
import { updateTag } from "next/cache";

import { getActionContext } from "#lib/action-messages";
import {
  mfaCodeFormSchema,
  passkeyCredentialFormSchema,
  passkeyNameFormSchema,
} from "#lib/auth-input";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { requiredPublicId } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import {
  adminMfaStatusCacheTag,
  beginAdminPasskeyConfirmation,
  beginAdminPasskeyRegistration,
  confirmAdminMfaEnrollment,
  deleteAdminPasskey,
  disableAdminMfa,
  finishAdminPasskeyRegistration,
  regenerateAdminMfaRecoveryCodes,
  renameAdminPasskey,
  startAdminMfaEnrollment,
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
 * The operator's own second factor, managed from their account settings.
 *
 * These carry a session rather than a challenge token: the account is already
 * signed in, and the code it presents proves the authenticator rather than the
 * account. `withAdminSessionReauth` is what turns a session the API has since
 * rejected into the login redirect — a refused *code* never reaches it, because
 * `lib/mfa.ts` classifies that as a form message first.
 */

/**
 * The passkey a row's form names. A form that names none did not come from
 * the list, so it is answered as a passkey that is not there.
 */
const parsePasskeyForm = async (
  formData: FormData,
  locale: Locale
): Promise<{ id: string } | { message: string }> => {
  const t = await getMessagesFor(locale);
  const notFound = t("admin.settings.mfa.validation.passkey_not_found");

  const id = requiredPublicId(notFound).safeParse(formData.get("passkey_id"));

  if (!id.success) {
    return { message: notFound };
  }

  return { id: id.data };
};

const parseMfaForm = async (
  formData: FormData,
  locale: Locale
): Promise<{ code: string } | { message: string }> => {
  const t = await getMessagesFor(locale);
  const code = mfaCodeFormSchema.safeParse(formData.get("code"));

  if (!code.success) {
    return { message: t("admin.auth.mfa.validation.code_required") };
  }

  return { code: code.data };
};

export const startAccountMfaEnrollmentAction = async (
  _prevState: MfaEnrollmentStartState,
  formData: FormData
): Promise<MfaEnrollmentStartState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const result = await withAdminSessionReauth(() =>
    startAdminMfaEnrollment(tenantId, "", locale, parseConfirmation(formData))
  );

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
  const { locale, tenantId } = await getActionContext(formData);

  const [t, input] = await Promise.all([
    getMessagesFor(locale),
    parseMfaForm(formData, locale),
  ]);

  if ("message" in input) {
    return { message: input.message, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    confirmAdminMfaEnrollment(tenantId, "", input.code, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(adminMfaStatusCacheTag(tenantId));

  // The session that authorized this call is the session it keeps; only a
  // challenge enrollment issues one, so nothing here changes who is signed in.
  return {
    message: t("admin.settings.mfa.enabled_done"),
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
  const { locale, tenantId } = await getActionContext(formData);

  const [t, input] = await Promise.all([
    getMessagesFor(locale),
    parseMfaForm(formData, locale),
  ]);

  if ("message" in input) {
    return { message: input.message, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    regenerateAdminMfaRecoveryCodes(tenantId, { code: input.code }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(adminMfaStatusCacheTag(tenantId));

  return {
    message: t("admin.settings.mfa.regenerate_done"),
    ok: true,
    recoveryCodes: result.recoveryCodes,
  };
};

/**
 * The first half of confirming a request with a passkey: regenerating the
 * recovery codes for an account that has no authenticator app to answer with
 * a code, or a change to the account's factors. The browser makes the
 * assertion with what this answers and hands it to
 * {@link regenerateAccountMfaRecoveryCodesWithPasskeyAction}, or to the
 * change as its confirmation.
 */
export const beginAccountPasskeyConfirmationAction = async (
  formData: FormData
): Promise<PasskeyCeremonyStartState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const result = await withAdminSessionReauth(() =>
    beginAdminPasskeyConfirmation(tenantId, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return { message: "", ok: true, optionsJson: result.optionsJson };
};

/**
 * Replace the recovery codes with the assertion the browser made, answering
 * the new batch for the card to show once, as the code's regeneration does.
 */
export const regenerateAccountMfaRecoveryCodesWithPasskeyAction = async (
  formData: FormData
): Promise<MfaRecoveryCodesState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const t = await getMessagesFor(locale);

  // A submission without a credential did not come from the ceremony, so it
  // is reported the way a ceremony that failed in the browser is.
  const credential = passkeyCredentialFormSchema.safeParse(
    formData.get("credential")
  );

  if (!credential.success) {
    return { message: t("admin.auth.mfa.passkey_failed"), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    regenerateAdminMfaRecoveryCodes(
      tenantId,
      { passkeyCredentialJson: credential.data },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(adminMfaStatusCacheTag(tenantId));

  return {
    message: t("admin.settings.mfa.regenerate_done"),
    ok: true,
    recoveryCodes: result.recoveryCodes,
  };
};

export const disableAccountMfaAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, input] = await Promise.all([
    getMessagesFor(locale),
    parseMfaForm(formData, locale),
  ]);

  if ("message" in input) {
    return { message: input.message, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    disableAdminMfa(tenantId, input.code, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(adminMfaStatusCacheTag(tenantId));

  // The answer names what was removed and nothing about what is left: the
  // card's status line, read again after `updateTag`, is what says whether a
  // passkey keeps multi-factor authentication on.
  return {
    message: t("admin.settings.mfa.disable_done"),
    ok: true,
  };
};

/**
 * The first half of adding a passkey from the account settings. The browser
 * creates the credential with what this answers and hands it to
 * {@link finishAccountPasskeyRegistrationAction}.
 */
export const beginAccountPasskeyRegistrationAction = async (
  formData: FormData
): Promise<PasskeyCeremonyStartState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const result = await withAdminSessionReauth(() =>
    beginAdminPasskeyRegistration(tenantId, "", locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return { message: "", ok: true, optionsJson: result.optionsJson };
};

/**
 * Store the passkey the browser created. The first factor of an account
 * brings its recovery codes, answered here for the card to show once, as an
 * authenticator's enrollment does.
 */
export const finishAccountPasskeyRegistrationAction = async (
  formData: FormData
): Promise<PasskeyRegistrationState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const t = await getMessagesFor(locale);

  // A submission without a credential did not come from the ceremony, so it
  // is reported the way a ceremony that failed in the browser is.
  const credential = passkeyCredentialFormSchema.safeParse(
    formData.get("credential")
  );

  if (!credential.success) {
    return { message: t("admin.auth.mfa.passkey_failed"), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    finishAdminPasskeyRegistration(
      tenantId,
      "",
      credential.data,
      locale,
      parseConfirmation(formData)
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(adminMfaStatusCacheTag(tenantId));

  return {
    message: t("admin.settings.mfa.passkey_added"),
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
  const { locale, tenantId } = await getActionContext(formData);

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

  const result = await withAdminSessionReauth(() =>
    renameAdminPasskey(tenantId, input.id, name.data, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(adminMfaStatusCacheTag(tenantId));

  return { message: t("admin.settings.mfa.passkey_named"), ok: true };
};

export const deleteAccountPasskeyAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, input] = await Promise.all([
    getMessagesFor(locale),
    parsePasskeyForm(formData, locale),
  ]);

  if ("message" in input) {
    return { message: input.message, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    deleteAdminPasskey(tenantId, input.id, parseConfirmation(formData), locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(adminMfaStatusCacheTag(tenantId));

  return { message: t("admin.settings.mfa.passkey_removed"), ok: true };
};
