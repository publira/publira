import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { getMessages } from "#lib/get-messages";
import { loginNoticeMessage, loginNoticeTone } from "#lib/login-notice";
import type { LoginNotice } from "#lib/login-notice";

const LoginNoticeText = async ({ notice }: { notice: LoginNotice }) => {
  const t = await getMessages();

  return loginNoticeMessage(t, notice);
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
