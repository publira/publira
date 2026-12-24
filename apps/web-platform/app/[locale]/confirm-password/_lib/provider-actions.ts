"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { authTokenFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { getPlatformLocale } from "#lib/locale";
import { startProviderSignIn } from "#lib/provider-sign-in";
import { setUpNoticePath } from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";

/**
 * Send a new operator to a provider to set their account up with it, in place
 * of a password.
 */
export const startProviderSetUpAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();

  const parsed = z
    .object({
      provider: z.enum(SIGN_IN_PROVIDERS),
      token: await authTokenFormSchema(await getPlatformLocale()),
    })
    .safeParse({
      provider: formData.get("provider"),
      token: formData.get("token"),
    });

  if (!parsed.success) {
    redirect("/confirm-password?status=invalid");
  }

  const { provider, token } = parsed.data;
  const url = await startProviderSignIn(provider, { intent: "setup", token });

  redirect(url ?? setUpNoticePath("unavailable", provider, token));
};
