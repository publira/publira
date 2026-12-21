import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import { LinkButton } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import { getTenantId } from "#lib/tenant-id";

import { requestPasswordResetAction } from "./_lib/actions";
import { parseForgotPasswordSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.auth.forgot_password.title") };
};

interface ForgotPasswordPageProps {
  params: Promise<{ tenant_id: string }>;
  searchParams: Promise<{ requested?: string }>;
}

const ForgotPasswordFallback = () => (
  <AuthScreen.Body>
    <Skeleton className="h-16 w-full" />
    <Skeleton className="h-9 w-48" />
  </AuthScreen.Body>
);

const ForgotPasswordPageContent = async ({
  searchParams,
}: ForgotPasswordPageProps) => {
  const tenantId = await getTenantId();

  const { requested } = parseForgotPasswordSearchParams(await searchParams);

  return requested ? (
    <AuthScreen.Body>
      <FormMessage variant="success">
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="admin.auth.forgot_password.requested_sent" />
        </Suspense>
      </FormMessage>
      <AuthScreen.Note>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="admin.auth.forgot_password.requested_help" />
        </Suspense>
      </AuthScreen.Note>
      <div className="flex flex-wrap gap-3">
        <Suspense fallback={<SkeletonButton className="w-36" />}>
          <LinkButton render={<Link href="/login" />}>
            <Message message="admin.auth.forgot_password.to_login" />
          </LinkButton>
        </Suspense>
        <Suspense fallback={<SkeletonButton className="w-48" />}>
          <LinkButton
            render={<Link href="/forgot-password" />}
            variant="outline"
          >
            <Message message="admin.auth.forgot_password.try_another_email" />
          </LinkButton>
        </Suspense>
      </div>
    </AuthScreen.Body>
  ) : (
    <>
      <AuthScreen.Body>
        <ActionForm.Root
          action={requestPasswordResetAction}
          className="grid gap-4"
        >
          <input name="tenant_id" type="hidden" value={tenantId} />

          <Field.Root>
            <Field.Label required>
              <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
                <Message message="admin.auth.fields.email_label" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                autoComplete="email"
                name="email"
                placeholder="admin@example.com"
                required
                type="email"
              />
            </Field.Content>
          </Field.Root>

          <Suspense fallback={<SkeletonButton className="w-48" />}>
            <ActionForm.Submit className="justify-self-start">
              <Message message="admin.auth.forgot_password.submit" />
            </ActionForm.Submit>
          </Suspense>
        </ActionForm.Root>
      </AuthScreen.Body>

      <AuthScreen.Footer>
        <p>
          <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
            <Link
              className="text-primary underline underline-offset-4"
              href="/login"
            >
              <Message message="admin.auth.forgot_password.to_login" />
            </Link>
          </Suspense>
        </p>
      </AuthScreen.Footer>
    </>
  );
};

const ForgotPasswordPage = ({
  params,
  searchParams,
}: ForgotPasswordPageProps) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <AuthScreen.TitleRow>
          <AuthScreen.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-40" />}>
              <Message message="admin.auth.forgot_password.title" />
            </Suspense>
          </AuthScreen.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console#signing-in">
              <Message message="admin.auth.forgot_password.title" />
            </ConsoleHelpLink>
          </Suspense>
        </AuthScreen.TitleRow>
        <AuthScreen.Tagline>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="admin.auth.forgot_password.description" />
          </Suspense>
        </AuthScreen.Tagline>
      </AuthScreen.Header>

      <Suspense fallback={<ForgotPasswordFallback />}>
        <ForgotPasswordPageContent
          params={params}
          searchParams={searchParams}
        />
      </Suspense>
    </AuthScreen.Main>

    <AuthScreen.Panel>
      <AuthScreen.Pattern />
    </AuthScreen.Panel>
  </AuthScreen.Root>
);

export default ForgotPasswordPage;
