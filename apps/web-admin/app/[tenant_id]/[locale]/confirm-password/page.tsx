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
import { getTenantId } from "#lib/tenant-id";

import { confirmPasswordAction } from "./_lib/actions";
import { parseConfirmPasswordSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return {
    title: t("admin.auth.confirm_password.title"),
  };
};

interface ConfirmPasswordPageProps {
  params: Promise<{ tenant_id: string }>;
  searchParams: Promise<{
    status?: string;
    token?: string;
  }>;
}

/** Why the link cannot be used. */
const FailureReason = ({ status }: { status: "expired" | "invalid" }) =>
  status === "expired" ? (
    <Message message="admin.auth.confirm_password.expired" />
  ) : (
    <Message message="admin.auth.confirm_password.invalid" />
  );

const FailureState = ({ status }: { status: "expired" | "invalid" }) => (
  <AuthScreen.Body>
    <FormMessage variant="destructive">
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <FailureReason status={status} />
      </Suspense>
    </FormMessage>
    <AuthScreen.Note>
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="admin.auth.confirm_password.failure_help" />
      </Suspense>
    </AuthScreen.Note>
    <div className="flex flex-wrap gap-3">
      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <LinkButton render={<Link href="/forgot-password" />}>
          <Message message="admin.auth.confirm_password.request_again" />
        </LinkButton>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-36" />}>
        <LinkButton render={<Link href="/login" />} variant="outline">
          <Message message="admin.auth.confirm_password.to_login" />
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

const ConfirmPasswordPageContent = async ({
  searchParams,
}: ConfirmPasswordPageProps) => {
  const tenantId = await getTenantId();

  const { status, token } = parseConfirmPasswordSearchParams(
    await searchParams
  );

  let failureStatus: "expired" | "invalid" | null = null;

  if (status === "expired" || status === "invalid") {
    failureStatus = status;
  } else if (token === "") {
    failureStatus = "invalid";
  }

  return failureStatus ? (
    <FailureState status={failureStatus} />
  ) : (
    <AuthScreen.Body>
      <AuthScreen.Note>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="admin.auth.confirm_password.description" />
        </Suspense>
      </AuthScreen.Note>

      <ActionForm.Root action={confirmPasswordAction} className="grid gap-4">
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input name="token" type="hidden" value={token} />

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-36" />}>
              <Message message="admin.auth.confirm_password.password_label" />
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
                  <Message message="admin.common.show_password" />
                </PasswordInput.Toggle>
              </Suspense>
            </PasswordInput.Root>
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-3 w-40" />}>
                <Message
                  message="admin.auth.fields.password_requirement"
                  values={{ count: PASSWORD_MIN_LENGTH }}
                />
              </Suspense>
            </Field.Description>
          </Field.Content>
        </Field.Root>

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-44" />}>
              <Message message="admin.auth.confirm_password.confirm_password_label" />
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
                  <Message message="admin.common.show_password" />
                </PasswordInput.Toggle>
              </Suspense>
            </PasswordInput.Root>
          </Field.Content>
        </Field.Root>

        <Suspense fallback={<SkeletonButton className="w-48" />}>
          <ActionForm.Submit className="justify-self-start">
            <Message message="admin.auth.confirm_password.submit" />
          </ActionForm.Submit>
        </Suspense>
      </ActionForm.Root>
    </AuthScreen.Body>
  );
};

const ConfirmPasswordPage = ({
  params,
  searchParams,
}: ConfirmPasswordPageProps) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <AuthScreen.TitleRow>
          <AuthScreen.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
              <Message message="admin.auth.confirm_password.title" />
            </Suspense>
          </AuthScreen.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console#signing-in">
              <Message message="admin.auth.confirm_password.title" />
            </ConsoleHelpLink>
          </Suspense>
        </AuthScreen.TitleRow>
        <AuthScreen.Tagline>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="admin.auth.confirm_password.eyebrow" />
          </Suspense>
        </AuthScreen.Tagline>
      </AuthScreen.Header>

      <Suspense fallback={<ConfirmPasswordFallback />}>
        <ConfirmPasswordPageContent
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

export default ConfirmPasswordPage;
