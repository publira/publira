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
import { getPlatformEmailSettings } from "#lib/email-settings";
import { getMessages } from "#lib/get-messages";

import { EmailSettingsForm } from "./_components/email-settings-form";
import {
  sendPlatformSmtpTestEmailAction,
  updatePlatformEmailSettingsAction,
} from "./_lib/actions";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.settings.email_title") };
};

const EmailSettingsFormSkeleton = () => (
  <ConsoleSection.Root>
    <SkeletonLine className="h-5 w-40" />
    <Skeleton className="h-9 w-full" />
    <Skeleton className="h-9 w-full" />
    <Skeleton className="h-9 w-full" />
    <Skeleton className="h-9 w-40" />
  </ConsoleSection.Root>
);

const EmailSettingsSection = async () => {
  const settingsResult = await getPlatformEmailSettings();

  return (
    <PlatformOperatorFieldset>
      <EmailSettingsForm
        {...(settingsResult.ok
          ? { initialSettings: settingsResult.settings }
          : { loadErrorMessage: settingsResult.message })}
        saveAction={updatePlatformEmailSettingsAction}
        testAction={sendPlatformSmtpTestEmailAction}
      />
    </PlatformOperatorFieldset>
  );
};

const PlatformEmailSettingsPage = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-8 w-40" />}>
              <Message message="platform.settings.email_heading" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/email">
              <Message message="platform.settings.email_heading" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="platform.settings.email_page_description" />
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
        <Suspense fallback={<EmailSettingsFormSkeleton />}>
          <EmailSettingsSection />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default PlatformEmailSettingsPage;
