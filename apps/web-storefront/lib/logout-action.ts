"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { logoutPublic } from "./auth";
import { tenantIdSchema } from "./auth-input";
import { clearPublicSessionCookie } from "./auth-session";
import { assertSameOrigin } from "./csrf";
import { localeFormSchema } from "./locale-form";
import { resolveAccessToken as getSession } from "./session";
import { tenantLocalePath } from "./tenant-locale-path";

const logoutInputSchema = z.object({
  locale: localeFormSchema,
  tenantId: tenantIdSchema,
});

/**
 * What a call is typed with. The values are still parsed: anything that can
 * POST to the Action decides what actually arrives.
 */
type LogoutInput = z.input<typeof logoutInputSchema>;

/**
 * Revoke the upstream session, drop the local cookie, and send the user to
 * `/{locale}/login`. `tenantId` and `locale` are both bound by the layout —
 * `next/root-params` is not available in Server Actions. A malformed call
 * names no tenant to sign out of and no page to go to, so it simply ends here.
 */
export const logoutAction = async (
  tenantId: LogoutInput["tenantId"],
  locale: LogoutInput["locale"]
): Promise<void> => {
  await assertSameOrigin();

  const parsed = logoutInputSchema.safeParse({ locale, tenantId });

  if (!parsed.success) {
    return;
  }

  const accessToken = await getSession();

  try {
    await logoutPublic(accessToken, parsed.data.tenantId);
  } catch {
    // Always clear local session cookie, even when upstream revoke fails.
  }

  await clearPublicSessionCookie();

  const loginPath = await tenantLocalePath(
    parsed.data.tenantId,
    parsed.data.locale,
    "/login"
  );

  redirect(loginPath);
};
