import type { StorefrontMessageAccessor } from "./messages";
import { RPC_NOTICES, rpcNoticeMessage } from "./rpc-notice";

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

/** The wording of a {@link LoginNotice}. */
export const loginNoticeMessage = (
  t: StorefrontMessageAccessor,
  notice: LoginNotice
): string => {
  switch (notice) {
    case "account_deleted": {
      return t("storefront.settings.deleted");
    }

    case "login_failed": {
      return t("storefront.auth.errors.login_failed");
    }

    case "social_expired": {
      return t("storefront.auth.social.errors.expired");
    }

    case "social_failed": {
      return t("storefront.auth.social.errors.failed");
    }

    case "social_refused": {
      return t("storefront.auth.social.errors.refused");
    }

    case "social_unavailable": {
      return t("storefront.auth.social.errors.unavailable");
    }

    case "two_step_expired": {
      return t("storefront.auth.two_step.expired");
    }

    default: {
      return rpcNoticeMessage(t, notice);
    }
  }
};
