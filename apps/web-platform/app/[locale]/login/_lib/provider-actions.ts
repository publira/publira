"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { nextPathFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { startProviderSignIn } from "#lib/provider-sign-in";
import { loginNoticePath } from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";

const providerLoginFormSchema = z.object({
  next: nextPathFormSchema,
  provider: z.enum(SIGN_IN_PROVIDERS),
});

/** Send the operator to a provider to sign in. */
export const startProviderLoginAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();

  const parsed = providerLoginFormSchema.safeParse({
    next: formData.get("next"),
    provider: formData.get("provider"),
  });

  // The button always names one, so there is nothing to tell the operator.
  if (!parsed.success) {
    redirect("/login");
  }

  const { next: nextPath, provider } = parsed.data;

  const url = await startProviderSignIn(provider, {
    intent: "login",
    nextPath,
  });

  redirect(url ?? loginNoticePath("unavailable", provider, nextPath));
};
