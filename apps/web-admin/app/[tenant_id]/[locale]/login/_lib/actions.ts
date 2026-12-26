"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { loginAdmin } from "#lib/auth";
import {
  emailFormSchema,
  nextPathFormSchema,
  passwordFormSchema,
} from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import {
  readLoginDeviceToken,
  writeLoginDeviceCookie,
} from "#lib/login-device-cookie";
import { getMessagesFor } from "#lib/messages";
import { MFA_PATH, writeMfaChallenge } from "#lib/mfa-challenge";
import { writeAdminSessionCookie } from "#lib/session-cookie";

const loginFormSchema = async (locale: Locale) =>
  z.object({
    email: await emailFormSchema(locale),
    next: nextPathFormSchema,
    password: await passwordFormSchema(locale),
  });

export const loginAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const input = toFormDataInput(formData, {
    email: "value",
    next: "value",
    password: "value",
  });

  const schema = await loginFormSchema(locale);
  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const { email, next: nextPath, password } = parsed.data;

  const result = await loginAdmin(
    email,
    password,
    tenantId,
    locale,
    await readLoginDeviceToken()
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The password was right whether or not a second factor is still owed, so
  // the device is kept in both cases.
  await writeLoginDeviceCookie(result.device);

  if (result.kind === "challenge") {
    try {
      await writeMfaChallenge({
        challengeToken: result.challengeToken,
        expiresAt: result.expiresAt.toString(),
        kind: result.challengeKind,
        methods: result.methods,
        nextPath,
        tenantId,
      });
    } catch (error) {
      // Same shape as the session cookie failure below: the password was
      // right, but the console cannot hold what it earned.
      console.error("[web-admin] mfa challenge seal failed", error);

      return {
        message: t("admin.auth.errors.login_processing_failed"),
        ok: false,
      };
    }

    redirect(MFA_PATH);
  }

  try {
    await writeAdminSessionCookie(tenantId, result);
  } catch (error) {
    // Not an RPC failure — sealing or writing the cookie broke, and the reason
    // is only visible in the log. Recorded, then reported as a login failure.
    console.error("[web-admin] login cookie seal failed", error);

    return {
      message: t("admin.auth.errors.login_processing_failed"),
      ok: false,
    };
  }

  redirect(nextPath);
};
