import { isAccountSuspendedRpcError } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { SESSION_REVOKED_PARAM_NAME } from "@publira/web-session/session-rejection";

import { isLoginNotice, NOTICE_PARAM_NAME } from "./login-notice";
import type { LoginNotice } from "./login-notice";
import { rpcNotice } from "./rpc-notice";
import { isSettingsNotice, settingsNoticePath } from "./settings-notice";
import type { SettingsNotice } from "./settings-notice";
import {
  SECURITY_SETTINGS_RETURN_TO,
  SETTINGS_RETURN_TO,
} from "./settings-paths";
import type { SettingsScreen } from "./settings-paths";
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
  delete: SETTINGS_RETURN_TO,
  email_change: SECURITY_SETTINGS_RETURN_TO,
  identity_unlink: SECURITY_SETTINGS_RETURN_TO,
  link: SECURITY_SETTINGS_RETURN_TO,
  mfa_disable: SECURITY_SETTINGS_RETURN_TO,
  passkey_add: SECURITY_SETTINGS_RETURN_TO,
  passkey_remove: SECURITY_SETTINGS_RETURN_TO,
};

/**
 * Where a sign-in that did not finish sends the reader back to: the sign-in
 * screen, or the settings screen a deletion, an email change, a link, or
 * turning multi-factor authentication off was started from. Without a notice the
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
  isAccountSuspendedRpcError(cause)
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
