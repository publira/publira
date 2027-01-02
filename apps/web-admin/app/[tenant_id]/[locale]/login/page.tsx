import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import { FormMessage } from "@publira/ui-components/form-message";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { AuthScreenTenantName } from "#components/auth-screen-tenant-name";
import { ConsoleHelpLink } from "#components/console-help-link";
import { ContinueWithProvider } from "#components/continue-with-provider";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import { getSignInOptions } from "#lib/sign-in-providers";
import type { SignInClient } from "#lib/sign-in-providers";
import { getTenantId } from "#lib/tenant-id";

import { LoginForm } from "./_components/login-form";
import { LoginNoticeMessage } from "./_components/login-notice";
import { PasskeySignIn } from "./_components/passkey-sign-in";
import { startProviderLoginAction } from "./_lib/provider-actions";
import { parseLoginSearchParams } from "./_lib/search-params";
import type { LoginSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.auth.login.title") };
};

type LoginPageProps = PageProps<"/[tenant_id]/[locale]/login">;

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

/**
 * The notices the query asks for: an accepted invitation, a finished reset, a
 * revoked session, or what a sign-in to a provider came to.
 */
const LoginFlash = ({
  invitedDone,
  passwordResetDone,
  passwordSignInDisabled,
  providerNotice,
  sessionRevoked,
}: Omit<LoginSearchParams, "nextPath"> & {
  passwordSignInDisabled: boolean;
}) => (
  <>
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
          {passwordSignInDisabled ? (
            <Message message="admin.auth.login.reset_done_password_off" />
          ) : (
            <Message message="admin.auth.login.reset_done" />
          )}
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

    {providerNotice ? (
      <FormMessage
        variant={
          providerNotice.notice === "accepted" ? "success" : "destructive"
        }
      >
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <LoginNoticeMessage
            {...providerNotice}
            passwordSignInDisabled={passwordSignInDisabled}
          />
        </Suspense>
      </FormMessage>
    ) : null}
  </>
);

/** A button for each of `clients`. */
const ProviderButtons = ({
  clients,
  nextPath,
  tenantId,
}: {
  clients: SignInClient[];
  nextPath: string;
  tenantId: string;
}) =>
  clients.map(({ provider }) => (
    <ContinueWithProvider
      action={startProviderLoginAction}
      key={provider}
      provider={provider}
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="next" type="hidden" value={nextPath} />
    </ContinueWithProvider>
  ));

/**
 * The ways in below the password form, each a form of its own. The passkey
 * control renders none in a browser that cannot use one, so the divider shows
 * only while there is a form below it. That control appears once the page has
 * hydrated, so it comes last, and from `lg` up, where the screen centres the
 * form, the block keeps its space while it is empty: neither the providers nor
 * the password form moves as it appears.
 */
const OtherWaysIn = ({ children }: { children: ReactNode }) => (
  <div className="hidden gap-3 has-[form]:grid lg:invisible lg:grid lg:has-[form]:visible">
    <p className="text-center text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="inline-block h-4 w-8" />}>
        <Message message="admin.auth.providers.divider" />
      </Suspense>
    </p>
    {children}
  </div>
);

/**
 * The ways to sign in. The whole screen below the title waits for the tenant's
 * sign-in options, since they say whether there is a form at all.
 */
const LoginPageContent = async ({
  searchParams,
}: Pick<LoginPageProps, "searchParams">) => {
  const tenantId = await getTenantId();

  const [query, { clients, passwordSignInDisabled }] = await Promise.all([
    searchParams,
    getSignInOptions(tenantId),
  ]);

  const { nextPath, ...notices } = parseLoginSearchParams(query);

  if (passwordSignInDisabled) {
    return (
      <AuthScreen.Body>
        <LoginFlash {...notices} passwordSignInDisabled />
        <div className="grid gap-3">
          <ProviderButtons
            clients={clients}
            nextPath={nextPath}
            tenantId={tenantId}
          />
        </div>
      </AuthScreen.Body>
    );
  }

  return (
    <>
      <AuthScreen.Body>
        <LoginForm nextPath={nextPath} tenantId={tenantId}>
          <LoginFlash {...notices} passwordSignInDisabled={false} />
        </LoginForm>
        <OtherWaysIn>
          <ProviderButtons
            clients={clients}
            nextPath={nextPath}
            tenantId={tenantId}
          />
          <PasskeySignIn>
            <input name="tenant_id" type="hidden" value={tenantId} />
            <input name="next" type="hidden" value={nextPath} />
            <Suspense fallback={<SkeletonButton className="w-full" />}>
              <ActionForm.Submit className="w-full" variant="outline">
                <ActionForm.Idle>
                  <Message message="admin.auth.login.passkey_submit" />
                </ActionForm.Idle>
                <ActionForm.Pending>
                  <Message message="admin.auth.login.passkey_pending" />
                </ActionForm.Pending>
              </ActionForm.Submit>
            </Suspense>
          </PasskeySignIn>
        </OtherWaysIn>
      </AuthScreen.Body>

      <AuthScreen.Footer>
        <p>
          <ForgotPasswordLink />
        </p>
      </AuthScreen.Footer>
    </>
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
    </AuthScreen.Main>

    <AuthScreen.Panel>
      <AuthScreen.Pattern />
    </AuthScreen.Panel>
  </AuthScreen.Root>
);

export default LoginPage;
