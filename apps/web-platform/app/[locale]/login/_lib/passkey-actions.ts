"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import {
  nextPathFormSchema,
  passkeyCredentialFormSchema,
} from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { PLATFORM_MFA_STATUS_CACHE_TAG } from "#lib/mfa";
import type { PasskeyCeremonyStartState } from "#lib/mfa-action-state";
import {
  beginPlatformPasskeyLogin,
  finishPlatformPasskeyLogin,
} from "#lib/passkey-login";
import { writePlatformSessionCookie } from "#lib/session-cookie";

/**
 * The first half of a sign-in with a passkey. The browser asks the
 * authenticator with what this answers and hands the assertion to
 * {@link finishPasskeyLoginAction}.
 */
export const beginPasskeyLoginAction =
  async (): Promise<PasskeyCeremonyStartState> => {
    await assertSameOrigin();
    const locale = await getPlatformLocale();
    const result = await beginPlatformPasskeyLogin(locale);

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
  const locale = await getPlatformLocale();
  const t = await getMessagesFor(locale);

  const parsed = passkeyLoginFormSchema.safeParse(
    toFormDataInput(formData, { credential: "value", next: "value" })
  );

  if (!parsed.success) {
    return { message: t("platform.auth.login.passkey_failed"), ok: false };
  }

  const { credential, next: nextPath } = parsed.data;
  const result = await finishPlatformPasskeyLogin(credential, locale);

  // The audit log records the attempt whatever it came to, and the account
  // settings list when each passkey was last used.
  updateTag(platformAuditLogsCacheTag);
  updateTag(PLATFORM_MFA_STATUS_CACHE_TAG);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  try {
    await writePlatformSessionCookie(result.session);
  } catch (error) {
    // Sealing or writing the cookie broke; the reason is only in the log.
    console.error("[web-platform] passkey login cookie seal failed", error);

    return { message: t("platform.auth.login.processing_failed"), ok: false };
  }

  redirect(nextPath);
};
