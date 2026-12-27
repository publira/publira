"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { requestAdminEmailChange } from "#lib/auth";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";

/**
 * The API checks the addresses and the password; this only refuses a form with
 * a blank field.
 */
const emailChangeSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const emailRequired = t("admin.auth.fields.validation.email_required");
  const passwordRequired = t("admin.auth.fields.validation.password_required");
  const email = z.string({ error: emailRequired }).trim().min(1, emailRequired);

  return z.object({
    currentEmail: email,
    currentPassword: z
      .string({ error: passwordRequired })
      .min(1, passwordRequired),
    newEmail: email,
  });
};

export const requestEmailChangeAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    emailChangeSchema(locale),
  ]);

  const fields = {
    currentEmail: { kind: "value", name: "current_email" },
    currentPassword: { kind: "value", name: "current_password" },
    newEmail: { kind: "value", name: "new_email" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { locale });
  }

  const { currentEmail, currentPassword, newEmail } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    requestAdminEmailChange(
      tenantId,
      currentEmail,
      newEmail,
      currentPassword,
      locale
    )
  );

  if (!result.ok) {
    return {
      message: result.message,
      ok: false,
    };
  }

  return {
    message: t("admin.settings.email_change.requested"),
    ok: true,
  };
};
