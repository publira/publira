import * as AuthScreen from "@publira/layouts/auth-screen";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Message } from "#components/message";
import {
  readEmailFlashCookie,
  SIGNUP_PENDING_EMAIL_COOKIE,
} from "#lib/email-flash-cookie";
import { getMessages } from "#lib/get-messages";

import { AuthHeader } from "../../_components/auth-header";
import { ReturnToLink } from "../../_components/return-to-link";
import { SignInPanel } from "../../_components/sign-in-panel";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("storefront.auth.signup_pending.title") };
};

/** The address is only known once the flash cookie is read, so it blocks. */
const SignupPendingRecipient = async () => {
  const email = await readEmailFlashCookie(SIGNUP_PENDING_EMAIL_COOKIE);

  if (!email) {
    return null;
  }

  return (
    <AuthScreen.Note>
      <Message message="storefront.auth.fields.sent_to" values={{ email }} />
    </AuthScreen.Note>
  );
};

const SignupPendingPage = ({
  searchParams,
}: PageProps<"/[tenant_id]/[locale]/signup/pending">) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthHeader>
        <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
          <Message message="storefront.auth.signup_pending.title" />
        </Suspense>
      </AuthHeader>

      <AuthScreen.Body>
        <AuthScreen.Text>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="storefront.auth.signup_pending.sent" />
          </Suspense>
        </AuthScreen.Text>
        <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
          <SignupPendingRecipient />
        </Suspense>
        <AuthScreen.Note>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="storefront.auth.fields.check_spam" />
          </Suspense>
        </AuthScreen.Note>
      </AuthScreen.Body>

      <AuthScreen.Footer>
        <p>
          <Suspense
            fallback={<SkeletonLine className="inline-block h-4 w-40" />}
          >
            <ReturnToLink
              href="/resend-verification"
              searchParams={searchParams}
            >
              <Message message="storefront.auth.signup_pending.to_resend_verification" />
            </ReturnToLink>
          </Suspense>
        </p>
        <p>
          <Suspense
            fallback={<SkeletonLine className="inline-block h-4 w-32" />}
          >
            <ReturnToLink href="/login" searchParams={searchParams}>
              <Message message="storefront.auth.fields.to_login" />
            </ReturnToLink>
          </Suspense>
        </p>
      </AuthScreen.Footer>
    </AuthScreen.Main>

    <SignInPanel />
  </AuthScreen.Root>
);

export default SignupPendingPage;
