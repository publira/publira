"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import {
  changePublicPassword,
  requestPublicEmailChange,
  unlinkMyIdentity,
} from "#lib/auth";
import type { AccountConfirmation } from "#lib/auth";
import {
  emailFormSchema,
  newPasswordFormSchema,
  newPasswordRefusalOf,
  passkeyCredentialFormSchema,
  passwordFormSchema,
  tenantIdFormSchema,
  tenantIdSchema,
} from "#lib/auth-input";
import {
  requirePublicSession,
  withPublicSessionReauth,
  writePublicSessionCookie,
} from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  emailRefusalMessage,
  emailRefusalNotice,
} from "#lib/email-refusal-message";
import { localeFormSchema, requireFormLocale } from "#lib/locale-form";
import { getMessagesFor } from "#lib/messages";
import { passwordRefusalNotice } from "#lib/password-refusal-message";
import {
  emailFieldNotice,
  passwordFieldNotice,
  settingsFormNotice,
  settingsNoticePath,
} from "#lib/settings-notice";
import { SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import { sendToProvider } from "#lib/social-sign-in-start";

import { confirmationRefusalMessage } from "./confirmation-refusal";
import { SECURITY_SETTINGS_RETURN_TO } from "./security-path";

const requestEmailChangeFormSchema = async (locale: Locale) => {
  const [currentEmail, currentPassword, newEmail, tenantId] = await Promise.all(
    [
      emailFormSchema(locale),
      passwordFormSchema(locale),
      emailFormSchema(locale),
      tenantIdFormSchema(locale),
    ]
  );

  return z.object({
    currentEmail,
    currentPassword,
    newEmail,
    tenantId,
    locale: localeFormSchema,
  });
};

export const requestEmailChangeAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  // The locale field falls back rather than failing, so a rejected submission
  // is still worded in the reader's language.
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const schema = await requestEmailChangeFormSchema(submittedLocale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      currentEmail: "value",
      currentPassword: "value",
      locale: "value",
      newEmail: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    const errorPath = await settingsNoticePath(
      submittedLocale,
      String(formData.get("tenantId") ?? ""),
      SECURITY_SETTINGS_RETURN_TO,
      settingsFormNotice(parsed.error, {
        currentEmail: emailFieldNotice,
        currentPassword: passwordFieldNotice,
        newEmail: emailFieldNotice,
      })
    );

    redirect(errorPath);
  }

  const { currentEmail, currentPassword, locale, newEmail, tenantId } =
    parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SECURITY_SETTINGS_RETURN_TO,
    tenantId
  );

  // A wrong `currentPassword` is `invalid_argument` with a field violation, not
  // `unauthenticated`, so it stays a form error instead of ending the session.
  const emailChange = await withPublicSessionReauth(
    locale,
    SECURITY_SETTINGS_RETURN_TO,
    () =>
      requestPublicEmailChange(
        tenantId,
        currentEmail,
        newEmail,
        { password: currentPassword },
        accessToken
      ),
    tenantId
  );

  if (!emailChange.ok) {
    const errorPath = await settingsNoticePath(
      locale,
      tenantId,
      SECURITY_SETTINGS_RETURN_TO,
      emailChange.wrongPassword
        ? "confirm_wrong_password"
        : emailRefusalNotice(emailChange.emailRefusal, "email_change_failed")
    );

    redirect(errorPath);
  }

  const successPath = await settingsNoticePath(
    locale,
    tenantId,
    SECURITY_SETTINGS_RETURN_TO,
    "email_change_requested"
  );

  redirect(successPath);
};

const confirmEmailChangeWithProviderFormSchema = async (locale: Locale) => {
  const [currentEmail, newEmail, tenantId] = await Promise.all([
    emailFormSchema(locale),
    emailFormSchema(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    currentEmail,
    newEmail,
    tenantId,
    locale: localeFormSchema,
    provider: z.enum(SIGN_IN_PROVIDERS),
  });
};

/**
 * The email change of an account without a password, which has none to
 * confirm with: the reader signs in again with the provider whose button they
 * pressed, and the callback asks for the change with that sign-in.
 */
export const confirmEmailChangeWithProviderAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const schema =
    await confirmEmailChangeWithProviderFormSchema(submittedLocale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      currentEmail: "value",
      locale: "value",
      newEmail: "value",
      provider: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    const errorPath = await settingsNoticePath(
      submittedLocale,
      String(formData.get("tenantId") ?? ""),
      SECURITY_SETTINGS_RETURN_TO,
      settingsFormNotice(parsed.error, {
        currentEmail: emailFieldNotice,
        newEmail: emailFieldNotice,
      })
    );

    redirect(errorPath);
  }

  const { currentEmail, locale, newEmail, provider, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SECURITY_SETTINGS_RETURN_TO,
    tenantId
  );

  await sendToProvider({
    accessToken,
    locale,
    provider,
    tenantId,
    emailChange: { currentEmail, newEmail },
    intent: "email_change",
    returnTo: SECURITY_SETTINGS_RETURN_TO,
  });
};

const requestEmailChangeWithPasskeyFormSchema = async (locale: Locale) => {
  const [currentEmail, newEmail, tenantId] = await Promise.all([
    emailFormSchema(locale),
    emailFormSchema(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    currentEmail,
    newEmail,
    tenantId,
    locale: localeFormSchema,
    passkeyCredential: passkeyCredentialFormSchema,
  });
};

/**
 * The email change of an account without a password, confirmed with an
 * assertion one of its passkeys made. A refusal stays on the form, with the
 * addresses the reader typed, beside the button they can try again with.
 */
export const requestEmailChangeWithPasskeyAction = async (
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const [t, schema] = await Promise.all([
    getMessagesFor(submittedLocale),
    requestEmailChangeWithPasskeyFormSchema(submittedLocale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      currentEmail: "value",
      locale: "value",
      newEmail: "value",
      passkeyCredential: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, {
        fallback: t("storefront.settings.email_change_failed"),
        locale: submittedLocale,
      }),
      ok: false,
    };
  }

  const { currentEmail, locale, newEmail, passkeyCredential, tenantId } =
    parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SECURITY_SETTINGS_RETURN_TO,
    tenantId
  );

  // An assertion that does not verify is `invalid_argument` on
  // `passkey_credential_json`, not `unauthenticated`, so it stays a form error
  // instead of ending the session.
  const emailChange = await withPublicSessionReauth(
    locale,
    SECURITY_SETTINGS_RETURN_TO,
    () =>
      requestPublicEmailChange(
        tenantId,
        currentEmail,
        newEmail,
        { passkeyCredential },
        accessToken
      ),
    tenantId
  );

  if (!emailChange.ok) {
    return {
      message: emailRefusalMessage(
        t,
        emailChange.emailRefusal,
        t("storefront.settings.email_change_failed")
      ),
      ok: false,
    };
  }

  redirect(
    await settingsNoticePath(
      locale,
      tenantId,
      SECURITY_SETTINGS_RETURN_TO,
      "email_change_requested"
    )
  );
};

const changePasswordFormSchema = async (locale: Locale) => {
  const [t, confirmPassword, currentPassword, newPassword, tenantId] =
    await Promise.all([
      getMessagesFor(locale),
      passwordFormSchema(locale),
      passwordFormSchema(locale),
      newPasswordFormSchema(locale),
      tenantIdFormSchema(locale),
    ]);

  return (
    z
      .object({
        confirmPassword,
        currentPassword,
        newPassword,
        tenantId,
        locale: localeFormSchema,
      })
      .refine((value) => value.newPassword === value.confirmPassword, {
        error: t("storefront.auth.errors.password_mismatch"),
        path: ["confirmPassword"],
      })
      // The API refuses this too, on the same grounds. Checking it here is what
      // gives the reader the reason: whatever the RPC rejects comes back as the
      // one message this form has for a refused submission.
      .refine((value) => value.newPassword !== value.currentPassword, {
        error: t("storefront.settings.password_unchanged"),
        path: ["newPassword"],
      })
  );
};

export const changePasswordAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  // The locale field falls back rather than failing, so a rejected submission
  // is still worded in the reader's language.
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const schema = await changePasswordFormSchema(submittedLocale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      confirmPassword: "value",
      currentPassword: "value",
      locale: "value",
      newPassword: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    const errorPath = await settingsNoticePath(
      submittedLocale,
      String(formData.get("tenantId") ?? ""),
      SECURITY_SETTINGS_RETURN_TO,
      settingsFormNotice(parsed.error, {
        // The two refinements above name these fields, and the new password's
        // own schema its length; anything else on them is a field left empty.
        confirmPassword: (issue) =>
          issue.code === "custom"
            ? "password_mismatch"
            : passwordFieldNotice(issue),
        currentPassword: passwordFieldNotice,
        newPassword: (issue) => {
          const refusal = newPasswordRefusalOf(issue);

          if (refusal) {
            return passwordRefusalNotice(refusal, "invalid");
          }

          return issue.code === "custom"
            ? "password_unchanged"
            : passwordFieldNotice(issue);
        },
      })
    );

    redirect(errorPath);
  }

  const { currentPassword, locale, newPassword, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SECURITY_SETTINGS_RETURN_TO,
    tenantId
  );

  // A wrong `currentPassword` is `invalid_argument` with a field violation, not
  // `unauthenticated`, so it stays a form error instead of ending the session.
  const changed = await withPublicSessionReauth(
    locale,
    SECURITY_SETTINGS_RETURN_TO,
    () =>
      changePublicPassword(tenantId, currentPassword, newPassword, accessToken),
    tenantId
  );

  if (!changed.ok) {
    const errorPath = await settingsNoticePath(
      locale,
      tenantId,
      SECURITY_SETTINGS_RETURN_TO,
      changed.wrongPassword
        ? "confirm_wrong_password"
        : passwordRefusalNotice(
            changed.passwordRefusal,
            "password_change_failed"
          )
    );

    redirect(errorPath);
  }

  // The change ended the token this request arrived with, so the browser that
  // made it is signed out too unless the replacement the API minted takes the
  // cookie's place before the redirect.
  await writePublicSessionCookie(changed.session, tenantId);

  const successPath = await settingsNoticePath(
    locale,
    tenantId,
    SECURITY_SETTINGS_RETURN_TO,
    "password_changed"
  );

  redirect(successPath);
};

/** The form of a row in Linked accounts, which links or unlinks one provider. */
const linkedAccountFormSchema = async (locale: Locale) => {
  const tenantId = await tenantIdFormSchema(locale);

  return z.object({
    locale: localeFormSchema,
    provider: z.enum(SIGN_IN_PROVIDERS),
    tenantId,
  });
};

/**
 * Link a provider account to the signed-in reader's: the reader signs in with
 * the provider whose button they pressed, and the callback links the account
 * they signed in to, whatever address it carries.
 */
export const linkIdentityAction = async (formData: FormData): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const schema = await linkedAccountFormSchema(submittedLocale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      provider: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    const errorPath = await settingsNoticePath(
      submittedLocale,
      String(formData.get("tenantId") ?? ""),
      SECURITY_SETTINGS_RETURN_TO,
      "linked_account_link_failed"
    );

    redirect(errorPath);
  }

  const { locale, provider, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SECURITY_SETTINGS_RETURN_TO,
    tenantId
  );

  await sendToProvider({
    accessToken,
    locale,
    provider,
    tenantId,
    intent: "link",
    returnTo: SECURITY_SETTINGS_RETURN_TO,
  });
};

const unlinkFormSchema = async (locale: Locale) => {
  const [base, password] = await Promise.all([
    linkedAccountFormSchema(locale),
    passwordFormSchema(locale),
  ]);

  return z.union([
    base.extend({ password }),
    base.extend({ passkeyCredential: passkeyCredentialFormSchema }),
  ]);
};

/**
 * Unlink a provider from the reader's account, confirmed with the password or
 * an assertion, and go back to the page with the outcome. A refusal stays in
 * the dialog the unlink was confirmed in, worded for the confirmation or, for
 * the last way into an account, in the words the row's hint uses.
 */
const unlinkIdentity = async (
  formData: FormData,
  expected: "passkey" | "password"
): Promise<ActionForm.State> => {
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const [t, schema] = await Promise.all([
    getMessagesFor(submittedLocale),
    unlinkFormSchema(submittedLocale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      passkeyCredential: "value",
      password: "value",
      provider: "value",
      tenantId: "value",
    })
  );

  if (
    !parsed.success ||
    ("password" in parsed.data ? "password" : "passkey") !== expected
  ) {
    return {
      message: t("storefront.settings.linked_account_unlink_failed"),
      ok: false,
    };
  }

  const { locale, provider, tenantId } = parsed.data;

  const confirmation: AccountConfirmation =
    "password" in parsed.data
      ? { password: parsed.data.password }
      : { passkeyCredential: parsed.data.passkeyCredential };

  const accessToken = await requirePublicSession(
    locale,
    SECURITY_SETTINGS_RETURN_TO,
    tenantId
  );

  const result = await withPublicSessionReauth(
    locale,
    SECURITY_SETTINGS_RETURN_TO,
    () => unlinkMyIdentity(tenantId, provider, confirmation, accessToken),
    tenantId
  );

  if (!result.ok) {
    return {
      message: confirmationRefusalMessage(
        t,
        locale,
        result,
        confirmation,
        t("storefront.settings.linked_account_unlink_failed"),
        { precondition: t("storefront.settings.linked_account_last") }
      ),
      ok: false,
    };
  }

  redirect(
    await settingsNoticePath(
      locale,
      tenantId,
      SECURITY_SETTINGS_RETURN_TO,
      "linked_account_unlinked"
    )
  );
};

/** Unlink a provider with the password the unlink dialog asked for. */
export const unlinkIdentityAction = async (
  _previousState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();

  return unlinkIdentity(formData, "password");
};

/**
 * Unlink a provider from an account without a password, with the assertion
 * `PasskeyConfirmation` added to the dialog's form.
 */
export const unlinkIdentityWithPasskeyAction = async (
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();

  return unlinkIdentity(formData, "passkey");
};

const unlinkWithProviderFormSchema = async (locale: Locale) => {
  const base = await linkedAccountFormSchema(locale);

  return base.extend({ confirmationProvider: z.enum(SIGN_IN_PROVIDERS) });
};

/**
 * Unlink a provider from an account without a password, which signs in again
 * with the provider whose button the reader pressed, the one being unlinked
 * or another. The provider to unlink waits with the sign-in, and the callback
 * asks for the unlink with it.
 */
export const unlinkIdentityWithProviderAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const schema = await unlinkWithProviderFormSchema(submittedLocale);

  // A form that names no tenant did not come from the page, and nothing can be
  // built for it to go back to without one: it is turned away as it is.
  const tenant = tenantIdSchema.safeParse(
    toFormDataInput(formData, { tenantId: "value" }).tenantId
  );

  if (!tenant.success) {
    return;
  }

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      confirmationProvider: "value",
      locale: "value",
      provider: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    redirect(
      await settingsNoticePath(
        submittedLocale,
        tenant.data,
        SECURITY_SETTINGS_RETURN_TO,
        "linked_account_unlink_failed"
      )
    );
  }

  const { confirmationProvider, locale, provider, tenantId } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    SECURITY_SETTINGS_RETURN_TO,
    tenantId
  );

  await sendToProvider({
    accessToken,
    locale,
    tenantId,
    intent: "identity_unlink",
    provider: confirmationProvider,
    returnTo: SECURITY_SETTINGS_RETURN_TO,
    target: provider,
  });
};
