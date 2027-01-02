import * as AuthScreen from "@publira/layouts/auth-screen";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

import { AuthHeader } from "../_components/auth-header";
import { SignInPanel } from "../_components/sign-in-panel";
import { SignupContent } from "./_components/signup-content";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("storefront.auth.signup.title") };
};

const SignupFormSkeleton = () => (
  <AuthScreen.Body>
    <div className="grid gap-2">
      <SkeletonLine className="h-4 w-20" />
      <Skeleton className="h-10 w-full" />
    </div>
    <div className="grid gap-2">
      <SkeletonLine className="h-4 w-28" />
      <Skeleton className="h-10 w-full" />
    </div>
    <div className="grid gap-2">
      <SkeletonLine className="h-4 w-20" />
      <Skeleton className="h-10 w-full" />
    </div>
    <Skeleton className="h-9 w-24" />
  </AuthScreen.Body>
);

const SignupPage = ({
  searchParams,
}: PageProps<"/[tenant_id]/[locale]/signup">) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthHeader>
        <Suspense fallback={<SkeletonLine className="h-7 w-20" />}>
          <Message message="storefront.auth.signup.title" />
        </Suspense>
      </AuthHeader>

      <Suspense fallback={<SignupFormSkeleton />}>
        <SignupContent searchParams={searchParams} />
      </Suspense>
    </AuthScreen.Main>

    <SignInPanel />
  </AuthScreen.Root>
);

export default SignupPage;
