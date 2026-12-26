"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { inviteTokenFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { startProviderSignIn } from "#lib/provider-sign-in";
import { invitationNoticePath } from "#lib/sign-in-notice";
import { CONSOLE_SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";

/** Send an invitee to a provider to accept the invitation with it. */
export const startProviderAcceptAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();

  const { locale, tenantId } = await getActionContext(formData);

  const parsed = z
    .object({
      provider: z.enum(CONSOLE_SIGN_IN_PROVIDERS),
      token: await inviteTokenFormSchema(locale),
    })
    .safeParse({
      provider: formData.get("provider"),
      token: formData.get("token"),
    });

  if (!parsed.success) {
    redirect("/accept-invite");
  }

  const { provider, token } = parsed.data;

  const url = await startProviderSignIn(tenantId, provider, {
    intent: "accept_invite",
    token,
  });

  redirect(url ?? invitationNoticePath("unavailable", provider, token));
};
