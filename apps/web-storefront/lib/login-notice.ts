import { RPC_NOTICES } from "./rpc-notice";

/**
 * The query parameter a redirect to the sign-in screen, or to a settings
 * screen, names what happened in. It carries a code from the screen's own
 * list, never a sentence: the screen words the code from the catalog in the
 * locale it is shown in, and anything else in the parameter is ignored.
 */
export const NOTICE_PARAM_NAME = "notice";

/** What a redirect to the sign-in screen can say happened. */
export const LOGIN_NOTICES = [
  "account_deleted",
  "account_suspended",
  "login_failed",
  "social_expired",
  "social_failed",
  "social_refused",
  "social_unavailable",
  "two_step_expired",
  ...RPC_NOTICES,
] as const;

export type LoginNotice = (typeof LOGIN_NOTICES)[number];

const LOGIN_NOTICE_SET: ReadonlySet<string> = new Set(LOGIN_NOTICES);

export const isLoginNotice = (value: string): value is LoginNotice =>
  LOGIN_NOTICE_SET.has(value);

/** A deleted account is the one outcome the sign-in screen reports as done. */
export const loginNoticeTone = (notice: LoginNotice): "error" | "success" =>
  notice === "account_deleted" ? "success" : "error";
