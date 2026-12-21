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
import {
  getTenantReaderIconPolicy,
  listReaderIconPresets,
} from "#lib/reader-icon-settings";
import { getTenantId } from "#lib/tenant-id";

import { SettingsTabNav } from "../_components/settings-tab-nav";
import { ReaderIconPolicyForm } from "./_components/reader-icon-policy-form";
import { ReaderIconPresetGallery } from "./_components/reader-icon-preset-gallery";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.settings.reader_icons_title") };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const ReaderIconSettingsSkeleton = () => (
  <ConsoleSection.Stack>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-12" />
      <Skeleton className="h-12" />
      <Skeleton className="h-12" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-32" />
      <Skeleton className="h-24" />
      <Skeleton className="h-10" />
    </ConsoleSection.Root>
  </ConsoleSection.Stack>
);

const ReaderIconSettings = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [policyResult, presetsResult, currentUserResult] = await Promise.all([
    getTenantReaderIconPolicy(tenantId, locale),
    listReaderIconPresets(tenantId, locale),
    getAdminCurrentUser(tenantId),
  ]);

  await redirectToLoginIfSessionRejected(
    policyResult,
    presetsResult,
    currentUserResult
  );

  const canEdit = isTenantAdminRole(
    currentUserResult.ok ? currentUserResult.user.role : undefined
  );

  return (
    <ConsoleSection.Stack>
      <ReaderIconPolicyForm
        canEdit={canEdit}
        initialPolicy={policyResult.ok ? policyResult.policy : undefined}
        loadErrorMessage={policyResult.ok ? undefined : policyResult.message}
        tenantId={tenantId}
      />

      <ReaderIconPresetGallery
        canEdit={canEdit}
        listErrorMessage={presetsResult.ok ? undefined : presetsResult.message}
        presets={presetsResult.ok ? presetsResult.presets : []}
        tenantId={tenantId}
      />
    </ConsoleSection.Stack>
  );
};

const ReaderIconSettingsPage = () => (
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
            <ConsoleHelpLink href="/console/setup/settings#reader-icons">
              <Message message="admin.settings.reader_icons_title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.reader_icons_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <div className="grid gap-6">
        <Suspense fallback={<SkeletonLine className="h-9 w-96" />}>
          <SettingsTabNav current="reader-icons" />
        </Suspense>
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.settings.section_error" />
            </Suspense>
          }
        >
          <Suspense fallback={<ReaderIconSettingsSkeleton />}>
            <ReaderIconSettings />
          </Suspense>
        </SectionErrorBoundary>
      </div>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default ReaderIconSettingsPage;
