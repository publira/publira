import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { PlatformOperatorFieldset } from "#components/platform-operator-fieldset";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getMessages } from "#lib/get-messages";
import { getPlatformRetentionDefaults } from "#lib/platform-policy";
import type { PlatformRetentionDefaults } from "#lib/platform-policy";

import { RetentionDefaultsForm } from "./_components/retention-defaults-form";

const NO_REVISION = 0n;

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.policy.retention.page_title") };
};

const emptyValues: PlatformRetentionDefaults = {
  contentEventDays: 1,
  dailyRankingSnapshotDays: 1,
  weeklyRankingSnapshotDays: 1,
  withdrawnCommentDays: 1,
};

const FormSkeleton = () => (
  <ConsoleSection.Root>
    <SkeletonLine className="h-6 w-32" />
    <Skeleton className="h-9 w-full" />
    <Skeleton className="h-9 w-full" />
  </ConsoleSection.Root>
);

const Content = async () => {
  const result = await getPlatformRetentionDefaults();

  return (
    <PlatformOperatorFieldset>
      <RetentionDefaultsForm
        loadErrorMessage={result.ok ? undefined : result.message}
        revision={result.ok ? result.revision : NO_REVISION}
        values={result.ok ? result.values : emptyValues}
      />
    </PlatformOperatorFieldset>
  );
};

const RetentionPage = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-8 w-28" />}>
              <Message message="platform.policy.retention.heading" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/platform-policies#retention">
              <Message message="platform.policy.retention.heading" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.retention.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="platform.settings.section_error" />
          </Suspense>
        }
      >
        <Suspense fallback={<FormSkeleton />}>
          <Content />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default RetentionPage;
