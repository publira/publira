import * as AuthScreen from "@publira/layouts/auth-screen";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

import { AuthHeader } from "../_components/auth-header";
import { SignInPanel } from "../_components/sign-in-panel";
import { ResendVerificationForm } from "./_components/resend-verification-form";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("storefront.auth.resend_verification.title") };
};

const ResendVerificationPage = ({
  searchParams,
}: PageProps<"/[tenant_id]/[locale]/resend-verification">) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthHeader>
        <Suspense fallback={<SkeletonLine className="h-7 w-80" />}>
          <Message message="storefront.auth.resend_verification.title" />
        </Suspense>
      </AuthHeader>

      <ResendVerificationForm searchParams={searchParams} />
    </AuthScreen.Main>

    <SignInPanel />
  </AuthScreen.Root>
);

export default ResendVerificationPage;
