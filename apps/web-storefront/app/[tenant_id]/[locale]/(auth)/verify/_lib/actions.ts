"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifyPublicEmail } from "#lib/auth";
import { authTokenFormSchema, tenantIdFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { localeFormSchema, requireFormLocale } from "#lib/locale-form";
import { readSignUpReturnTo } from "#lib/sign-up-return-cookie";
import { tenantLocalePath } from "#lib/tenant-locale-path";

import type { VerifyStatus } from "./search-params";

const verifyEmailFormSchema = async (locale: Locale) => {
  const [tenantId, token] = await Promise.all([
    tenantIdFormSchema(locale),
    authTokenFormSchema(locale),
  ]);

  return z.object({ locale: localeFormSchema, tenantId, token });
};

/**
 * Spends the link's token and activates the account. Opening the link only
 * offers this, so a client that fetches the link without the reader — a mail
 * scanner, a previewer — confirms nothing.
 *
 * The outcome replaces the token in the address, so reloading the screen
 * shows what happened instead of offering the confirmation again.
 */
export const verifyEmailAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get("locale"));
  const schema = await verifyEmailFormSchema(submittedLocale);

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
  const verified = await verifyPublicEmail(token, tenantId);
  const status: VerifyStatus = verified ? "verified" : "failed";
  const params = new URLSearchParams({ status });
  const returnTo = await readSignUpReturnTo();

  if (returnTo !== "/") {
    params.set("returnTo", returnTo);
  }

  const path = await tenantLocalePath(tenantId, locale, "/verify");

  redirect(`${path}?${params.toString()}`);
};
