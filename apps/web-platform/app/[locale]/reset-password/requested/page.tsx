import * as AuthScreen from "@publira/layouts/auth-screen";
import { LinkButton } from "@publira/ui-components/button";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

import { readResetPasswordRequestedEmail } from "../_lib/requested-email-cookie";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return {
    title: t("platform.auth.reset_password_requested.title"),
  };
};

/**
 * The address the mail went to is the only part of this screen that depends on
 * the request, so it is the only part behind a boundary of its own. It is
 * absent as often as it is present, which is why its fallback is nothing rather
 * than a skeleton.
 */
const SentTo = async () => {
  const email = await readResetPasswordRequestedEmail();

  if (!email) {
    return null;
  }

  return (
    <AuthScreen.Note>
      <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
        <Message
          message="platform.auth.reset_password_requested.sent_to"
          values={{ email }}
        />
      </Suspense>
    </AuthScreen.Note>
  );
};

const ResetPasswordRequestedPage = () => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <AuthScreen.TitleRow>
          <AuthScreen.Title>Publira</AuthScreen.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/platform-console#an-operators-own-account">
              <Message message="platform.auth.reset_password_requested.title" />
            </ConsoleHelpLink>
          </Suspense>
        </AuthScreen.TitleRow>
        <AuthScreen.Tagline>
          <Suspense fallback={<SkeletonLine className="h-4 w-44" />}>
            <Message message="platform.auth.reset_password_requested.title" />
          </Suspense>
        </AuthScreen.Tagline>
      </AuthScreen.Header>

      <AuthScreen.Body>
        <FormMessage variant="success">
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.auth.reset_password_requested.sent" />
          </Suspense>
        </FormMessage>

        <Suspense fallback={null}>
          <SentTo />
        </Suspense>

        <AuthScreen.Note>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.auth.reset_password_requested.check_spam" />
          </Suspense>
        </AuthScreen.Note>

        <div className="flex flex-wrap gap-3">
          <Suspense fallback={<SkeletonButton className="w-40" />}>
            <LinkButton render={<Link href="/login" />}>
              <Message message="platform.auth.reset_password_requested.to_login" />
            </LinkButton>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-48" />}>
            <LinkButton
              render={<Link href="/reset-password" />}
              variant="outline"
            >
              <Message message="platform.auth.reset_password_requested.try_another_email" />
            </LinkButton>
          </Suspense>
        </div>
      </AuthScreen.Body>
    </AuthScreen.Main>

    <AuthScreen.Panel>
      <AuthScreen.Pattern />
    </AuthScreen.Panel>
  </AuthScreen.Root>
);

export default ResetPasswordRequestedPage;
