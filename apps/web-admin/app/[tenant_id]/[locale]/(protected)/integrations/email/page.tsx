import * as ConsolePage from "@publira/layouts/admin/console-page";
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
  TenantAdminRoute,
  TenantRoleRouteSkeleton,
} from "#components/tenant-role-gate";
import {
  isSignedInTenantAdmin,
  redirectToLoginIfSessionRejected,
} from "#lib/auth-session";
import { getTenantEmailSettings } from "#lib/email-settings";
import { getMessages } from "#lib/get-messages";
import {
  getTenantInboundEmailSettings,
  listInboundEmailProviders,
} from "#lib/inbound-email-settings";
import { getLocale } from "#lib/locale";
import {
  getTenantMailEventSettings,
  listMailEventProviders,
} from "#lib/mail-event-settings";
import { getMessagesFor } from "#lib/messages";
import { storefrontOrigin } from "#lib/storefront-url";
import { getTenantForSession } from "#lib/tenant-detail";
import { getTenantId } from "#lib/tenant-id";

import { TenantEmailSettingsForm } from "./_components/tenant-email-settings-form";
import { TenantInboundEmailSettingsForm } from "./_components/tenant-inbound-email-settings-form";
import { TenantMailEventSettingsForm } from "./_components/tenant-mail-event-settings-form";

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isAdmin] = await Promise.all([
    getMessages(),
    isSignedInTenantAdmin(tenantId),
  ]);

  return {
    title: isAdmin
      ? t("admin.integrations.email_title")
      : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const SettingsEmailFormSkeleton = () => (
  <div className="grid gap-4">
    <SkeletonLine className="h-5 w-40" />
    <div className="grid gap-3">
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
    </div>
  </div>
);

const SettingsEmailForm = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [emailSettingsResult, tenantResult, t] = await Promise.all([
    getTenantEmailSettings(tenantId, locale),
    getTenantForSession(tenantId),
    getMessagesFor(locale),
  ]);

  await redirectToLoginIfSessionRejected(emailSettingsResult, tenantResult);

  return (
    <TenantEmailSettingsForm
      fromNamePlaceholder={
        (tenantResult.ok ? tenantResult.tenant.name : "") ||
        t("admin.settings.email.from_name_fallback")
      }
      {...(emailSettingsResult.ok
        ? { initialSettings: emailSettingsResult.settings }
        : { loadErrorMessage: emailSettingsResult.message })}
      tenantId={tenantId}
    />
  );
};

const SettingsInboundEmailFormSkeleton = () => (
  <div className="grid gap-4">
    <SkeletonLine className="h-5 w-32" />
    <div className="grid gap-3">
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
    </div>
  </div>
);

const SettingsInboundEmailForm = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [settingsResult, providersResult, tenantResult] = await Promise.all([
    getTenantInboundEmailSettings(tenantId, locale),
    listInboundEmailProviders(tenantId, locale),
    getTenantForSession(tenantId),
  ]);

  await redirectToLoginIfSessionRejected(
    settingsResult,
    providersResult,
    tenantResult
  );

  let loadErrorMessage: string | undefined;

  if (!settingsResult.ok) {
    loadErrorMessage = settingsResult.message;
  } else if (!providersResult.ok) {
    loadErrorMessage = providersResult.message;
  }

  return (
    <TenantInboundEmailSettingsForm
      initialSettings={
        settingsResult.ok && providersResult.ok
          ? settingsResult.settings
          : undefined
      }
      loadErrorMessage={loadErrorMessage}
      providers={providersResult.ok ? providersResult.providers : []}
      tenantId={tenantId}
      webhookOrigin={
        tenantResult.ok
          ? storefrontOrigin(tenantResult.tenant.domain)
          : undefined
      }
    />
  );
};

const SettingsMailEventFormSkeleton = () => (
  <div className="grid gap-4">
    <SkeletonLine className="h-5 w-40" />
    <div className="grid gap-3">
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
    </div>
  </div>
);

const SettingsMailEventForm = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [settingsResult, providersResult, emailSettingsResult, tenantResult] =
    await Promise.all([
      getTenantMailEventSettings(tenantId, locale),
      listMailEventProviders(tenantId, locale),
      getTenantEmailSettings(tenantId, locale),
      getTenantForSession(tenantId),
    ]);

  await redirectToLoginIfSessionRejected(
    settingsResult,
    providersResult,
    emailSettingsResult,
    tenantResult
  );

  let loadErrorMessage: string | undefined;

  if (!settingsResult.ok) {
    loadErrorMessage = settingsResult.message;
  } else if (!providersResult.ok) {
    loadErrorMessage = providersResult.message;
  }

  return (
    <TenantMailEventSettingsForm
      initialSettings={
        settingsResult.ok && providersResult.ok
          ? settingsResult.settings
          : undefined
      }
      loadErrorMessage={loadErrorMessage}
      providers={providersResult.ok ? providersResult.providers : []}
      sendsThroughPlatform={
        emailSettingsResult.ok &&
        !emailSettingsResult.settings.smtpOverrideEnabled
      }
      tenantId={tenantId}
      webhookOrigin={
        tenantResult.ok
          ? storefrontOrigin(tenantResult.tenant.domain)
          : undefined
      }
    />
  );
};

const IntegrationsEmailPage = () => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantAdminRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-24" />}>
                  <Message message="admin.integrations.email_title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/setup/email">
                  <Message message="admin.integrations.email_title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
                <Message message="admin.integrations.email_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
        </ConsolePage.Header>
        <ConsolePage.Content>
          <div className="grid gap-6">
            <SectionErrorBoundary
              title={
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="admin.integrations.email_error" />
                </Suspense>
              }
            >
              <Suspense fallback={<SettingsEmailFormSkeleton />}>
                <SettingsEmailForm />
              </Suspense>
            </SectionErrorBoundary>
            <SectionErrorBoundary
              title={
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="admin.settings.mail_events.section_error" />
                </Suspense>
              }
            >
              <Suspense fallback={<SettingsMailEventFormSkeleton />}>
                <SettingsMailEventForm />
              </Suspense>
            </SectionErrorBoundary>
            <SectionErrorBoundary
              title={
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="admin.settings.inbound_email.section_error" />
                </Suspense>
              }
            >
              <Suspense fallback={<SettingsInboundEmailFormSkeleton />}>
                <SettingsInboundEmailForm />
              </Suspense>
            </SectionErrorBoundary>
          </div>
        </ConsolePage.Content>
      </TenantAdminRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default IntegrationsEmailPage;
