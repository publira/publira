import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { RpcNoticeMessage } from "#components/rpc-notice-message";
import { loginNoticeTone } from "#lib/login-notice";
import type { LoginNotice } from "#lib/login-notice";

/** The catalog's sentence for a {@link LoginNotice}. */
export const LoginNoticeText = ({ notice }: { notice: LoginNotice }) => {
  switch (notice) {
    case "account_deleted": {
      return <Message message="storefront.settings.deleted" />;
    }

    case "account_suspended": {
      return (
        <>
          <Message message="storefront.auth.errors.account_suspended" />{" "}
          <LocaleLink className="underline underline-offset-4" href="/contact">
            <Message message="storefront.auth.errors.account_suspended_contact" />
          </LocaleLink>
        </>
      );
    }

    case "login_failed": {
      return <Message message="storefront.auth.errors.login_failed" />;
    }

    case "social_expired": {
      return <Message message="storefront.auth.social.errors.expired" />;
    }

    case "social_failed": {
      return <Message message="storefront.auth.social.errors.failed" />;
    }

    case "social_refused": {
      return <Message message="storefront.auth.social.errors.refused" />;
    }

    case "social_unavailable": {
      return <Message message="storefront.auth.social.errors.unavailable" />;
    }

    case "two_step_expired": {
      return <Message message="storefront.auth.two_step.expired" />;
    }

    default: {
      return <RpcNoticeMessage notice={notice} />;
    }
  }
};

/**
 * What the redirect to the sign-in screen said happened, worded from the
 * catalog in the screen's own locale.
 */
export const LoginNoticeMessage = ({ notice }: { notice: LoginNotice }) => (
  <FormMessage
    variant={loginNoticeTone(notice) === "success" ? "success" : "destructive"}
  >
    <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
      <LoginNoticeText notice={notice} />
    </Suspense>
  </FormMessage>
);
