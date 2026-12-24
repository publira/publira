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
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getMessages } from "#lib/get-messages";
import {
  getPlatformStorageSettings,
  toPlatformStorageSettings,
} from "#lib/storage-settings";

import { PlatformOperatorFieldset } from "./_components/platform-operator-fieldset";
import { StorageSettingsForm } from "./_components/storage-settings-form";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.storage.page_title") };
};

const FormSkeleton = () => (
  <ConsoleSection.Root>
    <SkeletonLine className="h-5 w-40" />
    <Skeleton className="h-9 w-full" />
    <Skeleton className="h-9 w-full" />
    <Skeleton className="h-9 w-full" />
    <Skeleton className="h-9 w-40" />
  </ConsoleSection.Root>
);

const StorageSettingsSection = async () => {
  const result = await getPlatformStorageSettings();

  return (
    <PlatformOperatorFieldset>
      <StorageSettingsForm
        loadErrorMessage={result.ok ? undefined : result.message}
        settings={result.ok ? result.settings : toPlatformStorageSettings()}
      />
    </PlatformOperatorFieldset>
  );
};

const PlatformStorageSettingsPage = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-8 w-40" />}>
              <Message message="platform.storage.heading" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/object-storage">
              <Message message="platform.storage.heading" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="platform.storage.page_description" />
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
          <StorageSettingsSection />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default PlatformStorageSettingsPage;
