"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import {
  nextPathFormSchema,
  passkeyCredentialFormSchema,
} from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import type { PasskeyCeremonyStartState } from "#lib/mfa-action-state";
import {
  beginAdminPasskeyLogin,
  finishAdminPasskeyLogin,
} from "#lib/passkey-login";
import { writeAdminSessionCookie } from "#lib/session-cookie";

/**
 * The first half of a sign-in with a passkey. The browser asks the
 * authenticator with what this answers and hands the assertion to
 * {@link finishPasskeyLoginAction}.
 */
export const beginPasskeyLoginAction = async (
  formData: FormData
): Promise<PasskeyCeremonyStartState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const result = await beginAdminPasskeyLogin(tenantId, locale);

  return result.ok
    ? { message: "", ok: true, optionsJson: result.optionsJson }
    : result;
};

const passkeyLoginFormSchema = z.object({
  credential: passkeyCredentialFormSchema,
  next: nextPathFormSchema,
});

/**
 * Exchange the assertion the browser made for a session, and go on to where
 * the sign-in was heading. A submission without an assertion did not come from
 * the passkey control, so it is reported the way one the API refused is.
 */
export const finishPasskeyLoginAction = async (
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const parsed = passkeyLoginFormSchema.safeParse(
    toFormDataInput(formData, { credential: "value", next: "value" })
  );

  if (!parsed.success) {
    return { message: t("admin.auth.passkey_failed"), ok: false };
  }

  const { credential, next: nextPath } = parsed.data;
  const result = await finishAdminPasskeyLogin(tenantId, credential, locale);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  try {
    await writeAdminSessionCookie(tenantId, result.session);
  } catch (error) {
    // Sealing or writing the cookie broke; the reason is only in the log.
    console.error("[web-admin] passkey login cookie seal failed", error);

    return { message: t("admin.auth.login_processing_failed"), ok: false };
  }

  redirect(nextPath);
};
