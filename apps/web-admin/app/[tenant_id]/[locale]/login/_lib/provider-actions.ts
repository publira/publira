"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionLocale } from "#lib/action-messages";
import { nextPathFormSchema, tenantIdFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { startProviderSignIn } from "#lib/provider-sign-in";
import { loginNoticePath } from "#lib/sign-in-notice";
import { CONSOLE_SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";

/** Send the operator to a provider to sign in. */
export const startProviderLoginAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();

  const parsed = z
    .object({
      next: nextPathFormSchema,
      provider: z.enum(CONSOLE_SIGN_IN_PROVIDERS),
      tenantId: await tenantIdFormSchema(await getActionLocale(formData)),
    })
    .safeParse({
      next: formData.get("next"),
      provider: formData.get("provider"),
      tenantId: formData.get("tenant_id"),
    });

  // The button always names one, so there is nothing to tell the operator.
  if (!parsed.success) {
    redirect("/login");
  }

  const { next: nextPath, provider, tenantId } = parsed.data;

  const url = await startProviderSignIn(tenantId, provider, {
    intent: "login",
    nextPath,
  });

  redirect(url ?? loginNoticePath("unavailable", provider, nextPath));
};
