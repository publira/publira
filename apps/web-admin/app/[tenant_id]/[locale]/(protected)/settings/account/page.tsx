import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  redirectToLoginIfSessionRejected,
  requireAdminSession,
} from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { confirmingProviders, getMyIdentities } from "#lib/identities";
import { getLocale } from "#lib/locale";
import { getAdminMfaStatus } from "#lib/mfa";
import { readPendingLink } from "#lib/pending-link";
import { CONSOLE_SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import { getSignInClients } from "#lib/sign-in-providers";
import { getTenantId } from "#lib/tenant-id";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import {
  EmailChangeForm,
  EmailChangeNeedsPassword,
} from "../_components/email-change-form";
import { LinkAccountForm } from "../_components/link-account-form";
import { LinkedAccountNotice } from "../_components/linked-account-notice";
import {
  LinkedAccountRow,
  LinkedAccountsCard,
} from "../_components/linked-accounts-card";
import { MfaSettingsCard } from "../_components/mfa-settings-card";
import {
  PasswordChangeForm,
  PasswordChangeNeedsPassword,
} from "../_components/password-change-form";
import { parseAccountNotice } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.settings.account_title") };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const MfaSectionSkeleton = () => (
  <div className="grid gap-4">
    <SkeletonLine className="h-5 w-40" />
    <Skeleton className="h-10" />
  </div>
);

const EmailChangeFormSkeleton = () => (
  <div className="grid gap-4">
    <SkeletonLine className="h-5 w-40" />
    <Skeleton className="h-16" />
    <Skeleton className="h-16" />
    <Skeleton className="h-20" />
    <Skeleton className="ml-auto h-10 w-36" />
  </div>
);

const PasswordChangeFormSkeleton = () => (
  <div className="grid gap-4">
    <SkeletonLine className="h-5 w-40" />
    <Skeleton className="h-16" />
    <Skeleton className="h-20" />
    <Skeleton className="h-16" />
    <Skeleton className="ml-auto h-10 w-36" />
  </div>
);

/**
 * Changing the address asks for the password, so an operator without one is
 * told to set it instead. A read that failed leaves the form, whose Action
 * says what is wrong.
 */
const EmailChangeSection = async () => {
  const tenantId = await getTenantId();
  const result = await getMyIdentities(tenantId);

  return result.ok && !result.hasPassword ? (
    <EmailChangeNeedsPassword />
  ) : (
    <EmailChangeForm tenantId={tenantId} />
  );
};

/** Changing the password asks for the current one, like {@link EmailChangeSection}. */
const PasswordChangeSection = async () => {
  const tenantId = await getTenantId();
  const result = await getMyIdentities(tenantId);

  return result.ok && !result.hasPassword ? (
    <PasswordChangeNeedsPassword />
  ) : (
    <PasswordChangeForm tenantId={tenantId} />
  );
};

const LinkedAccountsError = () => (
  <SectionError.Root>
    <SectionError.Heading>
      <SectionError.Title>
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="admin.settings.section_error" />
        </Suspense>
      </SectionError.Title>
      <SectionError.Description>
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="admin.settings.linked.load_failed" />
        </Suspense>
      </SectionError.Description>
    </SectionError.Heading>
  </SectionError.Root>
);

/**
 * The provider accounts the operator can sign in to the console with, left out
 * on a tenant that has no client for any provider unless one is still linked.
 */
const LinkedAccountsSection = async ({
  searchParams,
}: Pick<
  PageProps<"/[tenant_id]/[locale]/settings/account">,
  "searchParams"
>) => {
  const [tenantId, accessToken] = await Promise.all([
    getTenantId(),
    requireAdminSession(),
  ]);

  const [result, mfa, clients, pending, notice] = await Promise.all([
    getMyIdentities(tenantId),
    getAdminMfaStatus(tenantId),
    getSignInClients(tenantId),
    readPendingLink(accessToken),
    searchParams.then(parseAccountNotice),
  ]);

  if (!result.ok || !mfa.ok) {
    await redirectToLoginIfSessionRejected(
      ...[result, mfa].flatMap((read) => (read.ok ? [] : [read]))
    );

    return <LinkedAccountsError />;
  }

  const { hasPassword, identities } = result;
  const offered = new Set(clients.map(({ provider }) => provider));

  const rows = CONSOLE_SIGN_IN_PROVIDERS.flatMap((provider) => {
    const identity = identities.find((linked) => linked.provider === provider);

    return identity?.consoleLinkedAt || offered.has(provider)
      ? [{ identity, provider }]
      : [];
  });

  if (rows.length === 0) {
    return null;
  }

  return (
    <LinkedAccountsCard>
      {notice ? <LinkedAccountNotice {...notice} /> : null}
      {pending ? (
        <LinkAccountForm
          email={pending.email}
          factors={{
            authenticator: mfa.status.enabled,
            passkey: mfa.status.passkeys.length > 0,
          }}
          hasPassword={hasPassword}
          providers={confirmingProviders(identities, clients)}
          target={pending.identity.provider}
          tenantId={tenantId}
        />
      ) : null}
      <ul className="divide-y divide-border">
        {rows.map(({ identity, provider }) => (
          <LinkedAccountRow
            identity={identity}
            key={provider}
            provider={provider}
            tenantId={tenantId}
          />
        ))}
      </ul>
    </LinkedAccountsCard>
  );
};

const MfaSection = async () => {
  const tenantId = await getTenantId();

  const [result, locale, timeZone] = await Promise.all([
    getAdminMfaStatus(tenantId),
    getLocale(),
    getTenantDisplayTimeZone(tenantId),
  ]);

  if (!result.ok) {
    await redirectToLoginIfSessionRejected(result);

    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.settings.section_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message message="admin.settings.mfa.load_failed" />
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
      tenantId={tenantId}
      timeZone={timeZone}
    />
  );
};

const AccountSettingsPage = ({
  searchParams,
}: PageProps<"/[tenant_id]/[locale]/settings/account">) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-40" />}>
              <Message message="admin.settings.account_title" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/setup/your-account">
              <Message message="admin.settings.account_title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.account_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <div className="grid gap-6">
        <Suspense fallback={<EmailChangeFormSkeleton />}>
          <EmailChangeSection />
        </Suspense>
        {/* Where `/.well-known/change-password` sends a member, clear of the
            console's sticky bar. */}
        <div className="scroll-mt-20" id="password">
          <Suspense fallback={<PasswordChangeFormSkeleton />}>
            <PasswordChangeSection />
          </Suspense>
        </div>
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.settings.linked.title" />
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
              <Message message="admin.settings.mfa.title" />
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

export default AccountSettingsPage;
