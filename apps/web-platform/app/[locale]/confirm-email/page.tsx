import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { cn } from "@publira/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

import { confirmEmailAction } from "./_lib/actions";
import type { ConfirmEmailStatus } from "./_lib/search-params";
import { parseConfirmEmailSearchParams } from "./_lib/search-params";

const CONFIRM_EMAIL_LINK_CLASS_NAME = cn(
  "text-primary underline underline-offset-4"
);

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.auth.confirm_email.title") };
};

/**
 * What the confirmation link turned out to be. The branch is a decision about
 * what happened; the sentence and the link for each outcome are written, key
 * and all, in the two components below.
 */
type ConfirmEmailOutcome = ConfirmEmailStatus | "invalid_link";

const ConfirmEmailSentence = ({
  outcome,
}: {
  outcome: ConfirmEmailOutcome;
}) => {
  switch (outcome) {
    case "changed": {
      return <Message message="platform.auth.confirm_email.changed" />;
    }

    case "invalid_link": {
      return <Message message="platform.auth.confirm_email.invalid_link" />;
    }

    case "pending_current_email": {
      return (
        <Message message="platform.auth.confirm_email.pending_current_email" />
      );
    }

    case "pending_new_email": {
      return (
        <Message message="platform.auth.confirm_email.pending_new_email" />
      );
    }

    default: {
      return <Message message="platform.auth.confirm_email.failed" />;
    }
  }
};

/**
 * Where the outcome leaves the operator: a completed change has nothing left
 * to do on the settings screen, so the dashboard is the useful next one.
 */
const ConfirmEmailLink = ({ outcome }: { outcome: ConfirmEmailOutcome }) =>
  outcome === "changed" ? (
    <Link className={CONFIRM_EMAIL_LINK_CLASS_NAME} href="/">
      <Message message="platform.auth.confirm_email.to_dashboard" />
    </Link>
  ) : (
    <Link className={CONFIRM_EMAIL_LINK_CLASS_NAME} href="/account">
      <Message message="platform.auth.confirm_email.back_to_settings" />
    </Link>
  );

const ConfirmationBody = ({ outcome }: { outcome: ConfirmEmailOutcome }) => (
  <>
    <AuthScreen.Body>
      <AuthScreen.Text>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <ConfirmEmailSentence outcome={outcome} />
        </Suspense>
      </AuthScreen.Text>
    </AuthScreen.Body>
    <AuthScreen.Footer>
      <p>
        <Suspense fallback={<SkeletonLine className="inline-block h-4 w-28" />}>
          <ConfirmEmailLink outcome={outcome} />
        </Suspense>
      </p>
    </AuthScreen.Footer>
  </>
);

const ConfirmationSkeleton = () => (
  <>
    <AuthScreen.Body>
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-2/3" />
    </AuthScreen.Body>
    <AuthScreen.Footer>
      <Skeleton className="h-5 w-28" />
    </AuthScreen.Footer>
  </>
);

/**
 * Opening the link only offers the confirmation: the token is spent by the
 * form's Action, so the change waits for the operator to submit it.
 */
const ConfirmationPrompt = ({ token }: { token: string }) => (
  <AuthScreen.Body>
    <AuthScreen.Note>
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="platform.auth.confirm_email.description" />
      </Suspense>
    </AuthScreen.Note>

    <ActionForm.Root action={confirmEmailAction} className="grid gap-4">
      <input name="token" type="hidden" value={token} />

      <Suspense fallback={<SkeletonButton className="w-44" />}>
        <ActionForm.Submit className="justify-self-start">
          <Message message="platform.auth.confirm_email.submit" />
        </ActionForm.Submit>
      </Suspense>
    </ActionForm.Root>
  </AuthScreen.Body>
);

/**
 * The query decides between the outcome the Action reported, the
 * confirmation the link offers, and a link that carried no usable token.
 */
const ConfirmationResult = async ({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string | string[];
    token?: string | string[];
  }>;
}) => {
  const { status, token } = parseConfirmEmailSearchParams(await searchParams);

  if (status) {
    return <ConfirmationBody outcome={status} />;
  }

  if (!token) {
    return <ConfirmationBody outcome="invalid_link" />;
  }

  return <ConfirmationPrompt token={token} />;
};

const ConfirmEmailPage = ({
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
              <Message message="platform.auth.confirm_email.title" />
            </ConsoleHelpLink>
          </Suspense>
        </AuthScreen.TitleRow>
        <AuthScreen.Tagline>
          <Suspense fallback={<SkeletonLine className="h-4 w-44" />}>
            <Message message="platform.auth.confirm_email.title" />
          </Suspense>
        </AuthScreen.Tagline>
      </AuthScreen.Header>

      <Suspense fallback={<ConfirmationSkeleton />}>
        <ConfirmationResult searchParams={searchParams} />
      </Suspense>
    </AuthScreen.Main>

    <AuthScreen.Panel>
      <AuthScreen.Pattern />
    </AuthScreen.Panel>
  </AuthScreen.Root>
);

export default ConfirmEmailPage;
