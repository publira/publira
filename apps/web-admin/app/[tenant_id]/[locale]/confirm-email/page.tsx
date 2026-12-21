import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import { LinkButton } from "@publira/ui-components/button";
import { FormMessage } from "@publira/ui-components/form-message";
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

import { confirmEmailAction } from "./_lib/actions";
import type { ConfirmEmailStatus } from "./_lib/search-params";
import { parseConfirmEmailSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.auth.confirm_email.title") };
};

interface ConfirmEmailPageProps {
  params: Promise<{ tenant_id: string }>;
  searchParams: Promise<{
    status?: string;
    token?: string;
  }>;
}

/**
 * What the confirmation link turned out to be. The branch is a decision about
 * what happened; the sentences for each outcome are written, key and all, in
 * the two components below.
 */
type ConfirmEmailOutcome = ConfirmEmailStatus | "invalid_link";

/** Whether the link did what it was sent to do, which decides the tone. */
const isGoodOutcome = (outcome: ConfirmEmailOutcome): boolean =>
  outcome === "changed" ||
  outcome === "pending_current_email" ||
  outcome === "pending_new_email";

/** What happened, in the tone the outcome deserves. */
const ConfirmEmailHeadline = ({
  outcome,
}: {
  outcome: ConfirmEmailOutcome;
}) => {
  switch (outcome) {
    case "changed": {
      return <Message message="admin.auth.confirm_email.changed" />;
    }

    case "invalid_link": {
      return <Message message="admin.auth.confirm_email.invalid_link" />;
    }

    case "pending_current_email":
    case "pending_new_email": {
      return <Message message="admin.auth.confirm_email.pending" />;
    }

    default: {
      return <Message message="admin.auth.confirm_email.failed" />;
    }
  }
};

/** What the operator does next, which the two pending outcomes differ on. */
const ConfirmEmailHelp = ({ outcome }: { outcome: ConfirmEmailOutcome }) => {
  switch (outcome) {
    case "changed": {
      return <Message message="admin.auth.confirm_email.changed_help" />;
    }

    case "pending_current_email": {
      return (
        <Message message="admin.auth.confirm_email.pending_current_email" />
      );
    }

    case "pending_new_email": {
      return <Message message="admin.auth.confirm_email.pending_new_email" />;
    }

    default: {
      return <Message message="admin.auth.confirm_email.failure_help" />;
    }
  }
};

const ConfirmationBody = ({ outcome }: { outcome: ConfirmEmailOutcome }) => (
  <AuthScreen.Body>
    <FormMessage variant={isGoodOutcome(outcome) ? "success" : "destructive"}>
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <ConfirmEmailHeadline outcome={outcome} />
      </Suspense>
    </FormMessage>
    <AuthScreen.Note>
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <ConfirmEmailHelp outcome={outcome} />
      </Suspense>
    </AuthScreen.Note>
    <Suspense fallback={<SkeletonButton className="w-36" />}>
      <LinkButton
        className="justify-self-start"
        render={<Link href="/login" />}
      >
        <Message message="admin.auth.confirm_email.to_login" />
      </LinkButton>
    </Suspense>
  </AuthScreen.Body>
);

/**
 * Opening the link only offers the confirmation: the token is spent by the
 * form's Action, so the change waits for the operator to submit it.
 */
const ConfirmationPrompt = async ({ token }: { token: string }) => {
  const tenantId = await getTenantId();

  return (
    <AuthScreen.Body>
      <AuthScreen.Note>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="admin.auth.confirm_email.description" />
        </Suspense>
      </AuthScreen.Note>

      <ActionForm.Root action={confirmEmailAction} className="grid gap-4">
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input name="token" type="hidden" value={token} />

        <Suspense fallback={<SkeletonButton className="w-44" />}>
          <ActionForm.Submit className="justify-self-start">
            <Message message="admin.auth.confirm_email.submit" />
          </ActionForm.Submit>
        </Suspense>
      </ActionForm.Root>
    </AuthScreen.Body>
  );
};

const ConfirmEmailFallback = () => (
  <AuthScreen.Body>
    <Skeleton className="h-5 w-full" />
    <Skeleton className="h-5 w-full" />
    <Skeleton className="h-9 w-32" />
  </AuthScreen.Body>
);

/**
 * The query decides between the outcome the Action reported, the
 * confirmation the link offers, and a link that carried no usable token.
 */
const ConfirmEmailPageContent = async ({
  searchParams,
}: ConfirmEmailPageProps) => {
  const { status, token } = parseConfirmEmailSearchParams(await searchParams);

  if (status) {
    return <ConfirmationBody outcome={status} />;
  }

  if (!token) {
    return <ConfirmationBody outcome="invalid_link" />;
  }

  return <ConfirmationPrompt token={token} />;
};

const ConfirmEmailPage = ({ params, searchParams }: ConfirmEmailPageProps) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <AuthScreen.TitleRow>
          <AuthScreen.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
              <Message message="admin.auth.confirm_email.title" />
            </Suspense>
          </AuthScreen.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/setup/your-account#changing-your-email-address">
              <Message message="admin.auth.confirm_email.title" />
            </ConsoleHelpLink>
          </Suspense>
        </AuthScreen.TitleRow>
        <AuthScreen.Tagline>
          <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
            <Message message="admin.auth.confirm_email.processing" />
          </Suspense>
        </AuthScreen.Tagline>
      </AuthScreen.Header>

      <Suspense fallback={<ConfirmEmailFallback />}>
        <ConfirmEmailPageContent params={params} searchParams={searchParams} />
      </Suspense>
    </AuthScreen.Main>

    <AuthScreen.Panel>
      <AuthScreen.Pattern />
    </AuthScreen.Panel>
  </AuthScreen.Root>
);

export default ConfirmEmailPage;
