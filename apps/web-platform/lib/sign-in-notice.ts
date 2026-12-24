import type { IdentityChangeRefusal } from "./identities";
import type { SignInProvider } from "./sign-in-provider";

/** The query parameters a redirect names what a provider sign-in came to in. */
const NOTICE_PARAM_NAME = "notice";
const PROVIDER_PARAM_NAME = "provider";

/** What the sign-in screen says of a sign-in to a provider. */
export const LOGIN_NOTICES = [
  "failed",
  /** No operator signs in with the account. */
  "not_linked",
  "rate_limited",
  /** A new operator's account was set up with the provider. */
  "set_up",
  "unavailable",
] as const;

export type LoginNotice = (typeof LOGIN_NOTICES)[number];

/** What the screen a mailed link opens says of a sign-in that did not set the account up. */
export const SET_UP_NOTICES = [
  "failed",
  "linked_elsewhere",
  "rate_limited",
  "unavailable",
] as const;

export type SetUpNotice = (typeof SET_UP_NOTICES)[number];

/** What the account screen says of a link or an unlink. */
export const ACCOUNT_NOTICES = [
  "already_linked",
  "failed",
  "last_method",
  /** The account waiting to be linked was given up or waited too long. */
  "link_expired",
  "linked",
  "linked_elsewhere",
  "rate_limited",
  "unavailable",
  "unconfirmed",
  "unlinked",
  "unverified",
] as const satisfies readonly (
  | IdentityChangeRefusal
  | "link_expired"
  | "linked"
  | "unlinked"
)[];

export type AccountNotice = (typeof ACCOUNT_NOTICES)[number];

export const ACCOUNT_PATH = "/account";

const withNotice = (
  path: string,
  notice: string,
  provider: SignInProvider,
  params: Record<string, string> = {}
): string =>
  `${path}?${new URLSearchParams({
    ...params,
    [NOTICE_PARAM_NAME]: notice,
    [PROVIDER_PARAM_NAME]: provider,
  }).toString()}`;

/** The sign-in screen with `notice`, still leading on to `nextPath`. */
export const loginNoticePath = (
  notice: LoginNotice,
  provider: SignInProvider,
  nextPath = "/"
): string =>
  withNotice(
    "/login",
    notice,
    provider,
    nextPath === "/" ? {} : { next: nextPath }
  );

export const setUpNoticePath = (
  notice: SetUpNotice,
  provider: SignInProvider,
  token: string
): string => withNotice("/confirm-password", notice, provider, { token });

export const accountNoticePath = (
  notice: AccountNotice,
  provider: SignInProvider
): string => withNotice(ACCOUNT_PATH, notice, provider);
