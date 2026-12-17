import {
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import { SESSION_REVOKED_PARAM_NAME } from "./auth-shared";
import { isLoginNotice, NOTICE_PARAM_NAME } from "./login-notice";
import type { LoginNotice } from "./login-notice";
import { rpcNotice } from "./rpc-notice";
import { isSettingsNotice, settingsNoticePath } from "./settings-notice";
import type { SettingsNotice, SettingsScreen } from "./settings-notice";
import type { SignInProvider } from "./sign-in-provider";
import type { SignInIntent } from "./social-sign-in";
import { tenantLocalePath } from "./tenant-locale-path";

export interface SignInOrigin {
  intent: SignInIntent;
  locale: Locale;
  returnTo: string;
  tenantId: string;
}

/** The settings screen each sign-in for a signed-in reader is started from. */
export const CONFIRMING_SCREENS: Record<
  Exclude<SignInIntent, "login">,
  SettingsScreen
> = {
  delete: "/settings",
  email_change: "/settings/security",
  identity_unlink: "/settings/security",
  link: "/settings/security",
  mfa_disable: "/settings/security",
  passkey_add: "/settings/security",
  passkey_remove: "/settings/security",
};

/**
 * Where a sign-in that did not finish sends the reader back to: the sign-in
 * screen, or the settings screen a deletion, an email change, a link, or
 * turning two-step verification off was started from. Without a notice the
 * reader chose to stop, and nothing is said about it; a notice the screen
 * reached does not show is left out the same way.
 */
export const signInFailurePath = async (
  { intent, locale, returnTo, tenantId }: SignInOrigin,
  notice?: LoginNotice | SettingsNotice,
  provider?: SignInProvider
): Promise<string> => {
  if (intent !== "login") {
    const screen = CONFIRMING_SCREENS[intent];

    return notice && isSettingsNotice(notice)
      ? settingsNoticePath(locale, tenantId, screen, notice, provider)
      : tenantLocalePath(tenantId, locale, screen);
  }

  const path = await tenantLocalePath(tenantId, locale, "/login");
  const params = new URLSearchParams({ returnTo });

  if (notice && isLoginNotice(notice)) {
    params.set(NOTICE_PARAM_NAME, notice);
  }

  return `${path}?${params.toString()}`;
};

/**
 * What the sign-in screen is told about a sign-in `LoginWithIdToken` refused.
 * Its `unauthenticated` is a token the API could not verify, not a session:
 * the reader has none yet, so it is the sign-in that failed.
 *
 * A suspended account is told so, because signing in another way is refused
 * too. A server that predates the reason refuses it without one, which still
 * reads as `social_refused`.
 */
export const signInRefusalNotice = (cause: unknown) =>
  rpcErrorDisposition(cause) === "precondition" &&
  rpcErrorHasReason(cause, RPC_ERROR_REASON.accountSuspended)
    ? "account_suspended"
    : rpcNotice(cause, "social_failed", {
        precondition: "social_refused",
        unauthenticated: "social_failed",
      });

/**
 * The `reason` a first sign-in refused because the tenant has closed sign-up
 * carries to the sign-in screen, which shows the tenant's notice for it.
 */
export const SIGN_UP_CLOSED_REASON = "sign_up_closed";

/**
 * Where a first sign-in the tenant's closed sign-up refused sends the reader:
 * the sign-in screen, which keeps the way in for a reader who has an account
 * and says why none could be made.
 */
export const signUpClosedPath = async ({
  locale,
  returnTo,
  tenantId,
}: Omit<SignInOrigin, "intent">): Promise<string> => {
  const path = await tenantLocalePath(tenantId, locale, "/login");

  const params = new URLSearchParams({
    [SESSION_REVOKED_PARAM_NAME]: SIGN_UP_CLOSED_REASON,
    returnTo,
  });

  return `${path}?${params.toString()}`;
};
