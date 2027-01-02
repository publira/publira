import { profileCookieName } from "@publira/cookie-name";
import { cookies } from "next/headers";

import { returnToFormSchema } from "./auth-input";
import { cookieAttributes } from "./cookie-attributes";

/**
 * The page a reader signed up from, kept while they go to their mailbox: the
 * confirmation link is built by the API and carries only its token. A browser
 * without the cookie goes to the home page after the sign-in.
 */
export const SIGN_UP_RETURN_COOKIE = profileCookieName(
  "publira_web_storefront_sign_up_return"
);

/** As long as the confirmation link: `authLinkTTL` in `server/internal/outbox`. */
export const SIGN_UP_RETURN_COOKIE_MAX_AGE_SECONDS = 24 * 60 * 60;

export const writeSignUpReturnTo = async (returnTo: string): Promise<void> => {
  const cookieStore = await cookies();
  cookieStore.set({
    ...cookieAttributes(),
    maxAge: SIGN_UP_RETURN_COOKIE_MAX_AGE_SECONDS,
    name: SIGN_UP_RETURN_COOKIE,
    value: returnTo,
  });
};

export const clearSignUpReturnTo = async (): Promise<void> => {
  const cookieStore = await cookies();
  cookieStore.delete(SIGN_UP_RETURN_COOKIE);
};

/** The remembered path, held to the rules of a submitted one, or `/`. */
export const readSignUpReturnTo = async (): Promise<string> => {
  const cookieStore = await cookies();

  return returnToFormSchema.parse(
    cookieStore.get(SIGN_UP_RETURN_COOKIE)?.value
  );
};
