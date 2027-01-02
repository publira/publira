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

import { ConsoleHelpLink } from "#components/console-help-link";
import { ContinueWithProvider } from "#components/continue-with-provider";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import { getSignInOptions } from "#lib/sign-in-providers";
import type { SignInClient } from "#lib/sign-in-providers";

import { LoginForm } from "./_components/login-form";
import { LoginNoticeMessage } from "./_components/login-notice";
import { PasskeySignIn } from "./_components/passkey-sign-in";
import { startProviderLoginAction } from "./_lib/provider-actions";
import { parseLoginSearchParams } from "./_lib/search-params";
import type { LoginSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.auth.login.title") };
};

/**
 * The notices the query asks for: a revoked session, a finished reset or
 * setup, or what a sign-in to a provider came to.
 */
const LoginFlash = ({
  passwordResetDone,
  providerNotice,
  sessionRevoked,
  setupDone,
}: Omit<LoginSearchParams, "nextPath">) => (
  <>
    {sessionRevoked ? (
      <FormMessage variant="destructive">
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="platform.auth.login.session_revoked" />
        </Suspense>
      </FormMessage>
    ) : null}

    {passwordResetDone ? (
      <FormMessage variant="success">
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="platform.auth.login.reset_done" />
        </Suspense>
      </FormMessage>
    ) : null}

    {setupDone ? (
      <FormMessage variant="success">
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="platform.auth.login.setup_done" />
        </Suspense>
      </FormMessage>
    ) : null}

    {providerNotice ? (
      <FormMessage
        variant={providerNotice.notice === "set_up" ? "success" : "destructive"}
      >
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <LoginNoticeMessage {...providerNotice} />
        </Suspense>
      </FormMessage>
    ) : null}
  </>
);

/** A button for each of `clients`. */
const ProviderButtons = ({
  clients,
  nextPath,
}: {
  clients: SignInClient[];
  nextPath: string;
}) =>
  clients.map(({ provider }) => (
    <ContinueWithProvider
      action={startProviderLoginAction}
      key={provider}
      provider={provider}
    >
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
        <Message message="platform.auth.providers.divider" />
      </Suspense>
    </p>
    {children}
  </div>
);

/**
 * The ways to sign in, once the query and the platform's settings have
 * resolved.
 *
 * The path the operator is sent back to rides in a hidden field, and every
 * label around it is in the static shell. A form rendered beside a boundary of
 * that field's own could be submitted before the field streamed in, and would
 * send the operator to the dashboard instead, so the whole form waits for the
 * query. It waits for the settings too, which say whether there is a form.
 */
const LoginFormContent = async ({
  searchParams,
}: {
  searchParams: PageProps<"/[locale]/login">["searchParams"];
}) => {
  const [query, { clients, passwordSignInDisabled }] = await Promise.all([
    searchParams,
    getSignInOptions(),
  ]);

  const { nextPath, ...notices } = parseLoginSearchParams(query);

  if (passwordSignInDisabled) {
    return (
      <AuthScreen.Body>
        <LoginFlash {...notices} />
        <div className="grid gap-3">
          <ProviderButtons clients={clients} nextPath={nextPath} />
        </div>
      </AuthScreen.Body>
    );
  }

  return (
    <>
      <AuthScreen.Body>
        <LoginForm
          flash={<LoginFlash {...notices} />}
          nextField={<input name="next" type="hidden" value={nextPath} />}
        />
        <OtherWaysIn>
          <ProviderButtons clients={clients} nextPath={nextPath} />
          <PasskeySignIn>
            <input name="next" type="hidden" value={nextPath} />
            <Suspense fallback={<SkeletonButton className="w-full" />}>
              <ActionForm.Submit className="w-full" variant="outline">
                <ActionForm.Idle>
                  <Message message="platform.auth.login.passkey_submit" />
                </ActionForm.Idle>
                <ActionForm.Pending>
                  <Message message="platform.auth.login.passkey_pending" />
                </ActionForm.Pending>
              </ActionForm.Submit>
            </Suspense>
          </PasskeySignIn>
        </OtherWaysIn>
      </AuthScreen.Body>

      <AuthScreen.Footer>
        <p>
          <Suspense fallback={<SkeletonLine className="h-4 w-36" />}>
            <Link
              className="text-primary underline underline-offset-4"
              href="/reset-password"
            >
              <Message message="platform.auth.login.forgot_password" />
            </Link>
          </Suspense>
        </p>
      </AuthScreen.Footer>
    </>
  );
};

const LoginFormSkeleton = () => (
  <AuthScreen.Body>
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

const LoginPage = ({ searchParams }: PageProps<"/[locale]/login">) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <AuthScreen.TitleRow>
          <AuthScreen.Title>Publira</AuthScreen.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/platform-console#an-operators-own-account">
              <Message message="platform.auth.login.eyebrow" />
            </ConsoleHelpLink>
          </Suspense>
        </AuthScreen.TitleRow>
        <AuthScreen.Tagline>
          <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
            <Message message="platform.auth.login.eyebrow" />
          </Suspense>
        </AuthScreen.Tagline>
      </AuthScreen.Header>

      <Suspense fallback={<LoginFormSkeleton />}>
        <LoginFormContent searchParams={searchParams} />
      </Suspense>
    </AuthScreen.Main>

    <AuthScreen.Panel>
      <AuthScreen.Pattern />
    </AuthScreen.Panel>
  </AuthScreen.Root>
);

export default LoginPage;
