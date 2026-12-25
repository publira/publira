import type { IdentityLinkRefusal } from "./identities";
import type { ConsoleSignInProvider } from "./sign-in-provider";

/** The query parameters a redirect names what a provider sign-in came to in. */
const NOTICE_PARAM_NAME = "notice";
const PROVIDER_PARAM_NAME = "provider";

/** What the sign-in screen says of a sign-in to a provider. */
export const LOGIN_NOTICES = [
  /** The invitation was accepted with the account, which signs in from now on. */
  "accepted",
  "failed",
  /** No operator signs in with the account. */
  "not_linked",
  "rate_limited",
  "unavailable",
] as const;

export type LoginNotice = (typeof LOGIN_NOTICES)[number];

/** What the invitation screen says of a sign-in that did not accept it. */
export const INVITATION_NOTICES = [
  "already_linked",
  "failed",
  /** The invited account holds a second factor, which only signing in proves. */
  "link_after_sign_in",
  "linked_elsewhere",
  "rate_limited",
  "unavailable",
] as const;

export type InvitationNotice = (typeof INVITATION_NOTICES)[number];

/** What the account screen says of a link. */
export const ACCOUNT_NOTICES = [
  "already_linked",
  "failed",
  /** The account waiting to be linked was given up or waited too long. */
  "link_expired",
  "linked",
  "linked_elsewhere",
  "rate_limited",
  "unavailable",
  "unconfirmed",
  "unverified",
] as const satisfies readonly (
  | IdentityLinkRefusal
  | "link_expired"
  | "linked"
)[];

export type AccountNotice = (typeof ACCOUNT_NOTICES)[number];

export const ACCOUNT_PATH = "/settings/account";

const withNotice = (
  path: string,
  notice: string,
  provider: ConsoleSignInProvider,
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
  provider: ConsoleSignInProvider,
  nextPath = "/"
): string =>
  withNotice(
    "/login",
    notice,
    provider,
    nextPath === "/" ? {} : { next: nextPath }
  );

export const invitationNoticePath = (
  notice: InvitationNotice,
  provider: ConsoleSignInProvider,
  token: string
): string => withNotice("/accept-invite", notice, provider, { token });

export const accountNoticePath = (
  notice: AccountNotice,
  provider: ConsoleSignInProvider
): string => withNotice(ACCOUNT_PATH, notice, provider);
