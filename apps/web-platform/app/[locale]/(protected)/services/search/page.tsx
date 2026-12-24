import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { Fieldset } from "@publira/ui-components/fieldset";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { PlatformOperatorNotice } from "#components/platform-operator-notice";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { verifyPlatformSession } from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getPlatformDisplayTimeZone } from "#lib/platform-settings";
import { hasPlatformWriteRole } from "#lib/roles";
import {
  getPlatformSearchSettingsForRootLocale,
  toPlatformSearchSettings,
} from "#lib/search-settings";

import { SearchAnalysisForm } from "./_components/search-analysis-form";
import { SearchSettingsForm } from "./_components/search-settings-form";
import { SearchStatus } from "./_components/search-status";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.search.page_title") };
};

const SectionsSkeleton = () => (
  <>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-16 w-full" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-36 w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-40" />
    </ConsoleSection.Root>
  </>
);

const SearchSettingsSections = async () => {
  const [result, locale, timeZone, currentOperator] = await Promise.all([
    getPlatformSearchSettingsForRootLocale(),
    getLocale(),
    getPlatformDisplayTimeZone(),
    verifyPlatformSession(),
  ]);

  const readOnly = !hasPlatformWriteRole(currentOperator.role);

  if (!result.ok) {
    return (
      <>
        {readOnly ? <PlatformOperatorNotice /> : null}
        <Fieldset className="contents" disabled={readOnly}>
          <SearchSettingsForm
            loadErrorMessage={result.message}
            settings={toPlatformSearchSettings()}
          />
        </Fieldset>
      </>
    );
  }

  return (
    <>
      <SearchStatus
        locale={locale}
        settings={result.settings}
        timeZone={timeZone}
      />
      {readOnly ? <PlatformOperatorNotice /> : null}
      <Fieldset className="contents" disabled={readOnly}>
        <SearchSettingsForm settings={result.settings} />
      </Fieldset>
      {/* The SQL engine keeps no index, so it has no analysis to edit. */}
      {result.settings.engine === "sql" ? null : (
        <SearchAnalysisForm
          locale={locale}
          readOnly={readOnly}
          settings={result.settings}
        />
      )}
    </>
  );
};

const PlatformSearchSettingsPage = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-8 w-40" />}>
              <Message message="platform.search.heading" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/search">
              <Message message="platform.search.heading" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="platform.search.page_description" />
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
        <Suspense fallback={<SectionsSkeleton />}>
          <SearchSettingsSections />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default PlatformSearchSettingsPage;
