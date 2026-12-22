import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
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
import { getAdminCurrentUser, isTenantAdminRole } from "#lib/admin-auth";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getTenantCommunityLimitSettings } from "#lib/tenant-community-limits";
import { getTenantId } from "#lib/tenant-id";
import { getTenantRetentionSettings } from "#lib/tenant-retention-settings";

import { SettingsTabNav } from "../_components/settings-tab-nav";
import { TenantCommunityLimitsForm } from "./_components/tenant-community-limits-form";
import { TenantRetentionSettingsForm } from "./_components/tenant-retention-settings-form";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.settings.policy_title") };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const PolicyFormsSkeleton = () => (
  <ConsoleSection.Stack>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-32" />
      <Skeleton className="h-32" />
      <Skeleton className="h-32" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-32" />
      <Skeleton className="h-32" />
    </ConsoleSection.Root>
  </ConsoleSection.Stack>
);

const PolicyForms = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [communityResult, retentionResult, currentUserResult] =
    await Promise.all([
      getTenantCommunityLimitSettings(tenantId, locale),
      getTenantRetentionSettings(tenantId, locale),
      getAdminCurrentUser(tenantId),
    ]);

  await redirectToLoginIfSessionRejected(
    communityResult,
    retentionResult,
    currentUserResult
  );

  const canEdit = isTenantAdminRole(
    currentUserResult.ok ? currentUserResult.user.role : undefined
  );

  return (
    <ConsoleSection.Stack>
      <TenantCommunityLimitsForm
        canEdit={canEdit}
        initialSettings={communityResult.ok ? communityResult : undefined}
        loadErrorMessage={
          communityResult.ok ? undefined : communityResult.message
        }
        tenantId={tenantId}
      />

      <TenantRetentionSettingsForm
        canEdit={canEdit}
        initialSettings={retentionResult.ok ? retentionResult : undefined}
        loadErrorMessage={
          retentionResult.ok ? undefined : retentionResult.message
        }
        tenantId={tenantId}
      />
    </ConsoleSection.Stack>
  );
};

const PolicySettingsPage = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-24" />}>
              <Message message="admin.settings.title" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/setup/settings#limits-and-retention">
              <Message message="admin.settings.policy_title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.policy_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <div className="grid gap-6">
        <Suspense fallback={<SkeletonLine className="h-9 w-96" />}>
          <SettingsTabNav current="policy" />
        </Suspense>
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.settings.section_error" />
            </Suspense>
          }
        >
          <Suspense fallback={<PolicyFormsSkeleton />}>
            <PolicyForms />
          </Suspense>
        </SectionErrorBoundary>
      </div>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default PolicySettingsPage;
