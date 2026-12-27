import * as AuthScreen from "@publira/layouts/auth-screen";
import type { Metadata } from "next";

import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

import { AuthHeader } from "../_components/auth-header";
import { SignInPanel } from "../_components/sign-in-panel";
import { ResendVerificationForm } from "./_components/resend-verification-form";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("storefront.auth.resend_verification.title") };
};

const ResendVerificationPage = () => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthHeader>
        <Message message="storefront.auth.resend_verification.title" />
      </AuthHeader>

      <ResendVerificationForm />
    </AuthScreen.Main>

    <SignInPanel />
  </AuthScreen.Root>
);

export default ResendVerificationPage;
