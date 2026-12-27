import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { TenantIdField } from "#components/tenant-id-field";
import { getMessages } from "#lib/get-messages";

import { AuthHeader } from "../../_components/auth-header";
import { SignInPanel } from "../../_components/sign-in-panel";
import { BirthDateField, ConsentField } from "../_components/sign-up-fields";
import { continueSignUpAction } from "./_lib/actions";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("storefront.auth.social.continue.title") };
};

/**
 * Where a first sign-in with a provider asks for the consent the tenant
 * requires before the account is created.
 */
const ContinueSignUpPage = () => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthHeader>
        <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
          <Message message="storefront.auth.social.continue.title" />
        </Suspense>
      </AuthHeader>

      <AuthScreen.Body>
        <AuthScreen.Note>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="storefront.auth.social.continue.description" />
          </Suspense>
        </AuthScreen.Note>

        <ActionForm.Root action={continueSignUpAction} className="grid gap-4">
          <LocaleField />
          <TenantIdField />

          <Suspense fallback={null}>
            <BirthDateField />
          </Suspense>

          <Suspense fallback={null}>
            <ConsentField />
          </Suspense>

          <Suspense fallback={<SkeletonButton className="w-32" />}>
            <ActionForm.Submit className="justify-self-start">
              <ActionForm.Idle>
                <Message message="storefront.auth.social.continue.submit" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="storefront.auth.signup.submitting" />
              </ActionForm.Pending>
            </ActionForm.Submit>
          </Suspense>
        </ActionForm.Root>
      </AuthScreen.Body>

      <AuthScreen.Footer>
        <p>
          <Suspense
            fallback={<SkeletonLine className="inline-block h-4 w-24" />}
          >
            <LocaleLink
              href="/login"
              className="text-primary underline underline-offset-4"
            >
              <Message message="storefront.auth.fields.to_login" />
            </LocaleLink>
          </Suspense>
        </p>
      </AuthScreen.Footer>
    </AuthScreen.Main>

    <SignInPanel />
  </AuthScreen.Root>
);

export default ContinueSignUpPage;
