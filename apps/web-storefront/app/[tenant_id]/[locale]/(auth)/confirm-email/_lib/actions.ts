"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { accountCacheTag, confirmPublicEmailChange } from "#lib/auth";
import type { PublicEmailChangeConfirmResult } from "#lib/auth";
import { authTokenFormSchema, tenantIdFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { localeFormSchema, requireFormLocale } from "#lib/locale-form";
import { tenantLocalePath } from "#lib/tenant-locale-path";

import type { ConfirmEmailStatus } from "./search-params";

const confirmEmailFormSchema = async (locale: Locale) => {
  const [tenantId, token] = await Promise.all([
    tenantIdFormSchema(locale),
    authTokenFormSchema(locale),
  ]);

  return z.object({ locale: localeFormSchema, tenantId, token });
};

const confirmEmailStatus = (
  result: PublicEmailChangeConfirmResult | null
): ConfirmEmailStatus => {
  if (result?.changed) {
    return "changed";
  }

  if (result?.confirmed) {
    return result.pendingConfirmationFor === "current_email"
      ? "pending_current_email"
      : "pending_new_email";
  }

  return "failed";
};

/**
 * Spends the link's token. Opening the link only offers this, so a client
 * that fetches the link without the reader — a mail scanner, a previewer —
 * confirms nothing.
 *
 * The outcome replaces the token in the address, so reloading the screen
 * shows what happened instead of offering the confirmation again.
 */
export const confirmEmailAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));
  const schema = await confirmEmailFormSchema(submittedLocale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      tenantId: "value",
      token: "value",
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, { locale: submittedLocale }),
      ok: false,
    };
  }

  const { locale, tenantId, token } = parsed.data;
  const result = await confirmPublicEmailChange(token, tenantId);

  // The reader's address is on their account read, which the settings
  // screen shows.
  updateTag(accountCacheTag(tenantId));

  const status = confirmEmailStatus(result);
  const path = await tenantLocalePath(tenantId, locale, "/confirm-email");

  redirect(`${path}?${new URLSearchParams({ status }).toString()}`);
};
