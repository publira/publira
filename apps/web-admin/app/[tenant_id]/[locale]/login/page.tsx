import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import * as PasswordInput from "@publira/ui-components/password-input";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AuthScreenTenantName } from "#components/auth-screen-tenant-name";
import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import { getTenantId } from "#lib/tenant-id";

import { loginAction } from "./_lib/actions";
import { parseLoginSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.auth.login.title") };
};

interface LoginPageProps {
  params: Promise<{ tenant_id: string }>;
  searchParams: Promise<{
    invited?: string;
    next?: string;
    reason?: string;
    reset?: string;
  }>;
}

const LoginPageFallback = () => (
  <AuthScreen.Body>
    <Skeleton className="h-16 w-full" />
    <Skeleton className="h-16 w-full" />
    <Skeleton className="h-9 w-32" />
  </AuthScreen.Body>
);

const ForgotPasswordLink = () => (
  <Suspense fallback={<SkeletonLine className="h-4 w-36" />}>
    <Link
      className="text-primary underline underline-offset-4"
      href="/forgot-password"
    >
      <Message message="admin.auth.login.forgot_password" />
    </Link>
  </Suspense>
);

const LoginPageContent = async ({
  searchParams,
}: Pick<LoginPageProps, "searchParams">) => {
  const tenantId = await getTenantId();

  const { invitedDone, nextPath, passwordResetDone, sessionRevoked } =
    parseLoginSearchParams(await searchParams);

  return (
    <AuthScreen.Body>
      <ActionForm.Root action={loginAction} className="grid gap-4">
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input name="next" type="hidden" value={nextPath} />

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

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <Message message="admin.auth.fields.password_label" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <PasswordInput.Root>
              <PasswordInput.Control
                autoComplete="current-password"
                name="password"
                placeholder="••••••••"
                required
              />
              <Suspense fallback={null}>
                <PasswordInput.Toggle>
                  <Message message="admin.common.show_password" />
                </PasswordInput.Toggle>
              </Suspense>
            </PasswordInput.Root>
          </Field.Content>
        </Field.Root>

        {invitedDone ? (
          <FormMessage variant="success">
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="admin.auth.login.invited_done" />
            </Suspense>
          </FormMessage>
        ) : null}

        {passwordResetDone ? (
          <FormMessage variant="success">
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="admin.auth.login.reset_done" />
            </Suspense>
          </FormMessage>
        ) : null}

        {sessionRevoked ? (
          <FormMessage variant="destructive">
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="admin.auth.login.session_revoked" />
            </Suspense>
          </FormMessage>
        ) : null}

        <Suspense fallback={<SkeletonButton className="w-24" />}>
          <ActionForm.Submit className="justify-self-start">
            <Message message="admin.auth.login.submit" />
          </ActionForm.Submit>
        </Suspense>
      </ActionForm.Root>
    </AuthScreen.Body>
  );
};

const LoginPage = ({ searchParams }: LoginPageProps) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <AuthScreen.TitleRow>
          <AuthScreen.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-40" />}>
              <AuthScreenTenantName />
            </Suspense>
          </AuthScreen.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console#signing-in">
              <Message message="admin.auth.login.title" />
            </ConsoleHelpLink>
          </Suspense>
        </AuthScreen.TitleRow>
        <AuthScreen.Tagline>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.auth.login.eyebrow" />
          </Suspense>
        </AuthScreen.Tagline>
      </AuthScreen.Header>

      <Suspense fallback={<LoginPageFallback />}>
        <LoginPageContent searchParams={searchParams} />
      </Suspense>

      <AuthScreen.Footer>
        <p>
          <ForgotPasswordLink />
        </p>
      </AuthScreen.Footer>
    </AuthScreen.Main>

    <AuthScreen.Panel>
      <AuthScreen.Pattern />
    </AuthScreen.Panel>
  </AuthScreen.Root>
);

export default LoginPage;
