import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  redirectToLoginIfSessionRejected,
  requirePlatformSession,
} from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getMyIdentities } from "#lib/identities";
import { getLocale } from "#lib/locale";
import { getPlatformMfaStatus } from "#lib/mfa";
import { getOperatorProofOptions } from "#lib/operator-proof";
import { readPendingLink } from "#lib/pending-link";
import { getPlatformDisplayTimeZone } from "#lib/platform-settings";
import { SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import { getSignInOptions } from "#lib/sign-in-providers";

import {
  EmailChangeForm,
  EmailChangeFormSkeleton,
  EmailChangeNeedsPassword,
} from "./_components/email-change-form";
import { LinkAccountForm } from "./_components/link-account-form";
import { LinkedAccountNotice } from "./_components/linked-account-notice";
import {
  LinkedAccountRow,
  LinkedAccountsCard,
} from "./_components/linked-accounts-card";
import { MfaSettingsCard } from "./_components/mfa-settings-card";
import {
  PasswordChangeForm,
  PasswordChangeFormSkeleton,
  PasswordChangeNeedsPassword,
} from "./_components/password-change-form";
import { parseAccountNotice } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.settings.account_title") };
};

const MfaSectionSkeleton = () => (
  <div className="grid gap-4">
    <SkeletonLine className="h-5 w-40" />
    <Skeleton className="h-10" />
  </div>
);

const MfaSection = async () => {
  const [result, locale, timeZone] = await Promise.all([
    getPlatformMfaStatus(),
    getLocale(),
    getPlatformDisplayTimeZone(),
  ]);

  if (!result.ok) {
    await redirectToLoginIfSessionRejected(result);

    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="platform.settings.mfa.title" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message message="platform.settings.mfa.load_failed" />
            </Suspense>
          </SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  return (
    <MfaSettingsCard
      locale={locale}
      status={result.status}
      timeZone={timeZone}
    />
  );
};

/**
 * The accounts the operator can sign in with, left out on a platform that has
 * no client for any provider unless one is still linked.
 */
const LinkedAccountsSection = async ({
  searchParams,
}: {
  searchParams: PageProps<"/[locale]/account">["searchParams"];
}) => {
  const accessToken = await requirePlatformSession();

  const [result, options, pending, notice] = await Promise.all([
    getMyIdentities(),
    getSignInOptions(),
    readPendingLink(accessToken),
    searchParams.then(parseAccountNotice),
  ]);

  if (!result.ok) {
    await redirectToLoginIfSessionRejected(result);

    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="platform.settings.linked.title" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message message="platform.settings.linked.load_failed" />
            </Suspense>
          </SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const { hasPassword, identities } = result;
  const offered = new Set(options.clients.map(({ provider }) => provider));

  const rows = SIGN_IN_PROVIDERS.flatMap((provider) => {
    const identity = identities.find((linked) => linked.provider === provider);

    return identity || offered.has(provider) ? [{ identity, provider }] : [];
  });

  if (rows.length === 0) {
    return null;
  }

  const signsInWithPassword = hasPassword && !options.passwordSignInDisabled;
  const proof = await getOperatorProofOptions(accessToken);

  return (
    <LinkedAccountsCard>
      {notice ? <LinkedAccountNotice {...notice} /> : null}
      {pending ? (
        <LinkAccountForm
          email={pending.email}
          proof={proof}
          provider={pending.identity.provider}
        />
      ) : null}
      <ul className="divide-y divide-border">
        {rows.map(({ identity, provider }) => (
          <LinkedAccountRow
            identity={identity}
            isOnlySignInMethod={identities.length === 1 && !signsInWithPassword}
            key={provider}
            proof={proof}
            provider={provider}
          />
        ))}
      </ul>
    </LinkedAccountsCard>
  );
};

/**
 * Changing the address asks for the password, so an operator without one is
 * told to set it instead. A read that failed leaves the form, whose Action
 * says what is wrong.
 */
const EmailChange = async () => {
  const result = await getMyIdentities();

  return result.ok && !result.hasPassword ? (
    <EmailChangeNeedsPassword />
  ) : (
    <EmailChangeForm />
  );
};

/** Changing the password asks for the current one, like {@link EmailChange}. */
const PasswordChange = async () => {
  const result = await getMyIdentities();

  return result.ok && !result.hasPassword ? (
    <PasswordChangeNeedsPassword />
  ) : (
    <PasswordChangeForm />
  );
};

const PlatformAccountSettingsPage = ({
  searchParams,
}: PageProps<"/[locale]/account">) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-8 w-40" />}>
              <Message message="platform.settings.account_heading" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/platform-console#an-operators-own-account">
              <Message message="platform.settings.account_heading" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.settings.account_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <div className="grid gap-6">
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="platform.settings.email_change_title" />
            </Suspense>
          }
        >
          <Suspense fallback={<EmailChangeFormSkeleton />}>
            <EmailChange />
          </Suspense>
        </SectionErrorBoundary>
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="platform.settings.password_change_title" />
            </Suspense>
          }
        >
          <Suspense fallback={<PasswordChangeFormSkeleton />}>
            <PasswordChange />
          </Suspense>
        </SectionErrorBoundary>
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="platform.settings.linked.title" />
            </Suspense>
          }
        >
          <Suspense fallback={null}>
            <LinkedAccountsSection searchParams={searchParams} />
          </Suspense>
        </SectionErrorBoundary>
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="platform.settings.mfa.title" />
            </Suspense>
          }
        >
          <Suspense fallback={<MfaSectionSkeleton />}>
            <MfaSection />
          </Suspense>
        </SectionErrorBoundary>
      </div>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default PlatformAccountSettingsPage;
