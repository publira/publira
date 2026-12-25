import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import { LinkButton } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import * as PasswordInput from "@publira/ui-components/password-input";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { PASSWORD_MIN_LENGTH } from "@publira/utils/password";
import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { ContinueWithProvider } from "#components/continue-with-provider";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import { readPlatformPasswordResetLink } from "#lib/password-reset";
import { getSignInOptions } from "#lib/sign-in-providers";
import type { SignInClient } from "#lib/sign-in-providers";

import { SetUpNoticeMessage } from "./_components/set-up-notice";
import { confirmPasswordAction } from "./_lib/actions";
import { startProviderSetUpAction } from "./_lib/provider-actions";
import { parseConfirmPasswordSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return {
    title: t("platform.auth.confirm_password.title"),
  };
};

/** The link and the ways to sign in, read once for the title and the body. */
const readSetUp = cache(async (token: string) => {
  const [link, { clients, passwordSignInDisabled }] = await Promise.all([
    readPlatformPasswordResetLink(token),
    getSignInOptions(),
  ]);

  return {
    clients,
    link,
    // The API refuses a first password while one would sign nobody in.
    providerOnly: link?.acceptsProvider === true && passwordSignInDisabled,
  };
});

/** Why the link cannot be used, each reason carrying its own key. */
const FailureReason = ({ reason }: { reason: "expired" | "invalid" }) =>
  reason === "expired" ? (
    <Message message="platform.auth.confirm_password.expired" />
  ) : (
    <Message message="platform.auth.confirm_password.invalid" />
  );

const FailureState = ({ reason }: { reason: "expired" | "invalid" }) => (
  <AuthScreen.Body>
    <FormMessage variant="destructive">
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <FailureReason reason={reason} />
      </Suspense>
    </FormMessage>
    <AuthScreen.Note>
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="platform.auth.confirm_password.failure_help" />
      </Suspense>
    </AuthScreen.Note>
    <div className="flex flex-wrap gap-3">
      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <LinkButton render={<Link href="/reset-password" />}>
          <Message message="platform.auth.confirm_password.request_again" />
        </LinkButton>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-36" />}>
        <LinkButton render={<Link href="/login" />} variant="outline">
          <Message message="platform.auth.confirm_password.to_login" />
        </LinkButton>
      </Suspense>
    </div>
  </AuthScreen.Body>
);

const ConfirmPasswordFallback = () => (
  <AuthScreen.Body>
    <Skeleton className="h-5 w-full" />
    <Skeleton className="h-16 w-full" />
    <Skeleton className="h-16 w-full" />
    <Skeleton className="h-9 w-40" />
  </AuthScreen.Body>
);

/** A button for each of `clients` a new operator can set their account up with. */
const ProviderButtons = ({
  clients,
  token,
}: {
  clients: SignInClient[];
  token: string;
}) =>
  clients.map(({ provider }) => (
    <ContinueWithProvider
      action={startProviderSetUpAction}
      key={provider}
      provider={provider}
    >
      <input name="token" type="hidden" value={token} />
    </ContinueWithProvider>
  ));

/** Sets the password of the account `token` was mailed to. */
const NewPasswordForm = ({ token }: { token: string }) => (
  <ActionForm.Root action={confirmPasswordAction} className="grid gap-4">
    <input name="token" type="hidden" value={token} />

    <Field.Root>
      <Field.Label required>
        <Suspense fallback={<SkeletonLine className="h-4 w-36" />}>
          <Message message="platform.auth.confirm_password.password_label" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <PasswordInput.Root>
          <PasswordInput.Control
            autoComplete="new-password"
            name="password"
            placeholder="••••••••"
            required
          />
          <Suspense fallback={null}>
            <PasswordInput.Toggle>
              <Message message="platform.common.show_password" />
            </PasswordInput.Toggle>
          </Suspense>
        </PasswordInput.Root>
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-3 w-40" />}>
            <Message
              message="platform.auth.fields.password_requirement"
              values={{ count: PASSWORD_MIN_LENGTH }}
            />
          </Suspense>
        </Field.Description>
      </Field.Content>
    </Field.Root>

    <Field.Root>
      <Field.Label required>
        <Suspense fallback={<SkeletonLine className="h-4 w-44" />}>
          <Message message="platform.auth.confirm_password.confirm_password_label" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <PasswordInput.Root>
          <PasswordInput.Control
            autoComplete="new-password"
            name="confirm_password"
            placeholder="••••••••"
            required
          />
          <Suspense fallback={null}>
            <PasswordInput.Toggle>
              <Message message="platform.common.show_password" />
            </PasswordInput.Toggle>
          </Suspense>
        </PasswordInput.Root>
      </Field.Content>
    </Field.Root>

    <Suspense fallback={<SkeletonButton className="w-48" />}>
      <ActionForm.Submit className="justify-self-start">
        <Message message="platform.auth.confirm_password.submit" />
      </ActionForm.Submit>
    </Suspense>
  </ActionForm.Root>
);

/** The query and the link decide between the form and the two failure states. */
const ConfirmPasswordPageContent = async ({
  searchParams,
}: {
  searchParams: PageProps<"/[locale]/confirm-password">["searchParams"];
}) => {
  const { providerNotice, status, token } = parseConfirmPasswordSearchParams(
    await searchParams
  );

  if (status === "expired") {
    return <FailureState reason="expired" />;
  }

  if (status === "invalid" || token === "") {
    return <FailureState reason="invalid" />;
  }

  const { clients, link, providerOnly } = await readSetUp(token);

  // A link of the right form that no longer works has run out, been used, or
  // been replaced by a later one.
  if (link && !link.valid) {
    return <FailureState reason="expired" />;
  }

  const flash = providerNotice ? (
    <FormMessage variant="destructive">
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <SetUpNoticeMessage {...providerNotice} />
      </Suspense>
    </FormMessage>
  ) : null;

  if (providerOnly) {
    return (
      <AuthScreen.Body>
        {flash}
        <AuthScreen.Note>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.auth.confirm_password.provider_only_description" />
          </Suspense>
        </AuthScreen.Note>
        <div className="grid gap-3">
          <ProviderButtons clients={clients} token={token} />
        </div>
      </AuthScreen.Body>
    );
  }

  return (
    <AuthScreen.Body>
      {flash}
      <AuthScreen.Note>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="platform.auth.confirm_password.description" />
        </Suspense>
      </AuthScreen.Note>

      <NewPasswordForm token={token} />

      {link?.acceptsProvider && clients.length > 0 ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="platform.auth.confirm_password.provider_description" />
            </Suspense>
          </p>
          <ProviderButtons clients={clients} token={token} />
        </div>
      ) : null}
    </AuthScreen.Body>
  );
};

const PageTitle = async ({
  searchParams,
}: {
  searchParams: PageProps<"/[locale]/confirm-password">["searchParams"];
}) => {
  const { status, token } = parseConfirmPasswordSearchParams(
    await searchParams
  );

  if (status !== "" || token === "") {
    return <Message message="platform.auth.confirm_password.title" />;
  }

  const { providerOnly } = await readSetUp(token);

  return providerOnly ? (
    <Message message="platform.auth.confirm_password.provider_only_title" />
  ) : (
    <Message message="platform.auth.confirm_password.title" />
  );
};

const ConfirmPasswordPage = ({
  searchParams,
}: PageProps<"/[locale]/confirm-password">) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <AuthScreen.TitleRow>
          <AuthScreen.Title>Publira</AuthScreen.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/platform-console#an-operators-own-account">
              <PageTitle searchParams={searchParams} />
            </ConsoleHelpLink>
          </Suspense>
        </AuthScreen.TitleRow>
        <AuthScreen.Tagline>
          <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
            <PageTitle searchParams={searchParams} />
          </Suspense>
        </AuthScreen.Tagline>
      </AuthScreen.Header>

      <Suspense fallback={<ConfirmPasswordFallback />}>
        <ConfirmPasswordPageContent searchParams={searchParams} />
      </Suspense>
    </AuthScreen.Main>

    <AuthScreen.Panel>
      <AuthScreen.Pattern />
    </AuthScreen.Panel>
  </AuthScreen.Root>
);

export default ConfirmPasswordPage;
