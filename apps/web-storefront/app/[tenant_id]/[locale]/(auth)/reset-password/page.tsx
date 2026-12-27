import * as AuthScreen from "@publira/layouts/auth-screen";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

import { AuthHeader } from "../_components/auth-header";
import { SignInPanel } from "../_components/sign-in-panel";
import { ResetPasswordForm } from "./_components/reset-password-form";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("storefront.auth.reset_password.title") };
};

const ResetPasswordPage = () => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthHeader>
        <Suspense fallback={<SkeletonLine className="h-7 w-52" />}>
          <Message message="storefront.auth.reset_password.title" />
        </Suspense>
      </AuthHeader>

      <ResetPasswordForm />
    </AuthScreen.Main>

    <SignInPanel />
  </AuthScreen.Root>
);

export default ResetPasswordPage;
