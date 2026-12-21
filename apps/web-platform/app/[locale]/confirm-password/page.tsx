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
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

import { confirmPasswordAction } from "./_lib/actions";
import { parseConfirmPasswordSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return {
    title: t("platform.auth.confirm_password.title"),
  };
};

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

/** The query decides between the form and the two failure states. */
const ConfirmPasswordPageContent = async ({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string | string[];
    token?: string | string[];
  }>;
}) => {
  const { status, token } = parseConfirmPasswordSearchParams(
    await searchParams
  );

  if (status === "expired") {
    return <FailureState reason="expired" />;
  }

  if (status === "invalid" || token === "") {
    return <FailureState reason="invalid" />;
  }

  return (
    <AuthScreen.Body>
      <AuthScreen.Note>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="platform.auth.confirm_password.description" />
        </Suspense>
      </AuthScreen.Note>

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
    </AuthScreen.Body>
  );
};

const ConfirmPasswordPage = ({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string | string[];
    token?: string | string[];
  }>;
}) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <AuthScreen.TitleRow>
          <AuthScreen.Title>Publira</AuthScreen.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/platform-console#an-operators-own-account">
              <Message message="platform.auth.confirm_password.title" />
            </ConsoleHelpLink>
          </Suspense>
        </AuthScreen.TitleRow>
        <AuthScreen.Tagline>
          <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
            <Message message="platform.auth.confirm_password.title" />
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
