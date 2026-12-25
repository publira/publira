import * as AuthScreen from "@publira/layouts/auth-screen";
import { FormMessage } from "@publira/ui-components/form-message";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { ContinueWithProvider } from "#components/continue-with-provider";
import { Message } from "#components/message";
import { getTenantAdminInvitationState } from "#lib/auth";
import type { TenantAdminInvitationState } from "#lib/auth";
import { getMessages } from "#lib/get-messages";
import { getSignInOptions } from "#lib/sign-in-providers";
import type { SignInClient } from "#lib/sign-in-providers";
import { getTenantId } from "#lib/tenant-id";

import { AcceptInviteForm } from "./_components/accept-invite-form";
import { InvitationNoticeMessage } from "./_components/invitation-notice";
import { startProviderAcceptAction } from "./_lib/provider-actions";
import { parseAcceptInviteSearchParams } from "./_lib/search-params";
import type { AcceptInviteSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.auth.accept_invite.title") };
};

interface AcceptInvitePageProps {
  params: Promise<{ tenant_id: string }>;
  searchParams: Promise<{
    notice?: string;
    provider?: string;
    token?: string;
  }>;
}

/**
 * An invitation that cannot be used, and the one way on from it. Every such
 * ending on this screen — no invitation, a spent or cancelled one, a link with
 * no token at all — reads the same way, so they share one body.
 */
const AcceptInviteDeadEnd = ({ children }: { children: ReactNode }) => (
  <>
    <AuthScreen.Body>
      <FormMessage variant="destructive">{children}</FormMessage>
    </AuthScreen.Body>
    <AuthScreen.Footer>
      <p>
        <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
          <Link
            className="text-primary underline underline-offset-4"
            href="/login"
          >
            <Message message="admin.auth.confirm_email.to_login" />
          </Link>
        </Suspense>
      </p>
    </AuthScreen.Footer>
  </>
);

/** Why an invitation cannot be used. */
const AcceptInviteUnusable = ({
  status,
}: {
  status: TenantAdminInvitationState["status"];
}) => {
  switch (status) {
    case "accepted": {
      return <Message message="admin.auth.accept_invite.accepted" />;
    }

    case "canceled": {
      return <Message message="admin.auth.accept_invite.canceled" />;
    }

    default: {
      return <Message message="admin.auth.accept_invite.expired" />;
    }
  }
};

/** A button for each of `clients` the invitation can be accepted with. */
const ProviderButtons = ({
  clients,
  tenantId,
  token,
}: {
  clients: SignInClient[];
  tenantId: string;
  token: string;
}) =>
  clients.map(({ provider }) => (
    <ContinueWithProvider
      action={startProviderAcceptAction}
      key={provider}
      provider={provider}
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="token" type="hidden" value={token} />
    </ContinueWithProvider>
  ));

/**
 * What the buttons are for. While the console takes no password, the API
 * accepts the invitation with a provider account alone, so there is no form
 * they stand beside.
 */
const ProviderDescription = ({
  accountExists,
  passwordSignInDisabled,
}: {
  accountExists: boolean;
  passwordSignInDisabled: boolean;
}) => {
  if (passwordSignInDisabled) {
    return (
      <Message message="admin.auth.accept_invite.provider_only_description" />
    );
  }

  return accountExists ? (
    <Message message="admin.auth.accept_invite.provider_description_existing" />
  ) : (
    <Message message="admin.auth.accept_invite.provider_description" />
  );
};

const AcceptInviteFormContent = async ({
  providerNotice,
  token,
}: AcceptInviteSearchParams) => {
  const tenantId = await getTenantId();

  const [invitation, { clients, passwordSignInDisabled }] = await Promise.all([
    getTenantAdminInvitationState(tenantId, token),
    getSignInOptions(tenantId),
  ]);

  if (!invitation) {
    return (
      <AcceptInviteDeadEnd>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="admin.auth.accept_invite.not_found" />
        </Suspense>
      </AcceptInviteDeadEnd>
    );
  }

  if (invitation.status !== "pending") {
    return (
      <AcceptInviteDeadEnd>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <AcceptInviteUnusable status={invitation.status} />
        </Suspense>
      </AcceptInviteDeadEnd>
    );
  }

  return (
    <AuthScreen.Body>
      {providerNotice ? (
        <FormMessage variant="destructive">
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <InvitationNoticeMessage
              {...providerNotice}
              passwordSignInDisabled={passwordSignInDisabled}
            />
          </Suspense>
        </FormMessage>
      ) : null}
      <AuthScreen.Note>
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message
            message="admin.auth.accept_invite.email_invited"
            values={{ email: invitation.email, role: invitation.role }}
          />
        </Suspense>
      </AuthScreen.Note>

      {passwordSignInDisabled ? null : (
        <AcceptInviteForm
          accountExists={invitation.accountExists}
          tenantId={tenantId}
          token={token}
        />
      )}

      {clients.length > 0 ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <ProviderDescription
                accountExists={invitation.accountExists}
                passwordSignInDisabled={passwordSignInDisabled}
              />
            </Suspense>
          </p>
          <ProviderButtons
            clients={clients}
            tenantId={tenantId}
            token={token}
          />
        </div>
      ) : null}
    </AuthScreen.Body>
  );
};

const AcceptInvitePageContent = async ({
  searchParams,
}: Pick<AcceptInvitePageProps, "searchParams">) => {
  const parsed = parseAcceptInviteSearchParams(await searchParams);

  if (!parsed.token) {
    return (
      <AcceptInviteDeadEnd>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="admin.auth.accept_invite.invalid_token" />
        </Suspense>
      </AcceptInviteDeadEnd>
    );
  }

  return <AcceptInviteFormContent {...parsed} />;
};

const AcceptInviteFallback = () => (
  <AuthScreen.Body>
    <Skeleton className="h-40 w-full" />
  </AuthScreen.Body>
);

const AcceptInvitePage = ({ searchParams }: AcceptInvitePageProps) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <AuthScreen.TitleRow>
          <AuthScreen.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
              <Message message="admin.auth.accept_invite.title" />
            </Suspense>
          </AuthScreen.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/setup/members#inviting-a-member">
              <Message message="admin.auth.accept_invite.title" />
            </ConsoleHelpLink>
          </Suspense>
        </AuthScreen.TitleRow>
        <AuthScreen.Tagline>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="admin.auth.accept_invite.description" />
          </Suspense>
        </AuthScreen.Tagline>
      </AuthScreen.Header>

      <Suspense fallback={<AcceptInviteFallback />}>
        <AcceptInvitePageContent searchParams={searchParams} />
      </Suspense>
    </AuthScreen.Main>

    <AuthScreen.Panel>
      <AuthScreen.Pattern />
    </AuthScreen.Panel>
  </AuthScreen.Root>
);

export default AcceptInvitePage;
