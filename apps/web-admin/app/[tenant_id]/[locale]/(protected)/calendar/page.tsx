import { ChevronLeftIcon, ChevronRightIcon } from "@publira/icons";
import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { LinkButton } from "@publira/ui-components/button";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { formatPlainYearMonth } from "@publira/utils";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { listEpisodePublications } from "#lib/publishing-calendar";
import { getTenantEpisodeReviewSettings } from "#lib/tenant-episode-review-settings";
import { getTenantId } from "#lib/tenant-id";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import { MonthGrid } from "./_components/month-grid";
import {
  calendarMonthPeriod,
  currentCalendarMonth,
  groupByDay,
  shiftCalendarMonth,
  todayIn,
} from "./_lib/month";
import { parseCalendarSearchParams } from "./_lib/search-params";

type CalendarPageProps = PageProps<"/[tenant_id]/[locale]/calendar">;

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.calendar.title") };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const CalendarSkeleton = () => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <SkeletonLine className="h-6 w-40" />
        <SkeletonLine className="h-4 w-96" />
      </ConsoleSection.Heading>
      <ConsoleSection.Actions>
        <Skeleton className="h-9 w-72" />
      </ConsoleSection.Actions>
    </ConsoleSection.Header>
    <Skeleton className="h-[36rem]" />
  </ConsoleSection.Root>
);

const CalendarContent = async ({
  searchParams,
}: Pick<CalendarPageProps, "searchParams">) => {
  const [sp, tenantId] = await Promise.all([searchParams, getTenantId()]);

  const [locale, timeZone] = await Promise.all([
    getLocale(),
    getTenantDisplayTimeZone(tenantId),
  ]);

  const today = todayIn(timeZone);

  const month =
    parseCalendarSearchParams(sp).month || currentCalendarMonth(timeZone);

  const [result, reviewSettingsResult] = await Promise.all([
    listEpisodePublications(calendarMonthPeriod(month)),
    getTenantEpisodeReviewSettings(tenantId, locale),
  ]);

  await redirectToLoginIfSessionRejected(reviewSettingsResult);

  // Only to show where a release stands in review, so a read that failed
  // leaves that out rather than the schedule.
  const reviewRequired =
    reviewSettingsResult.ok && reviewSettingsResult.episodeReviewRequired;

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            {formatPlainYearMonth(month, { locale })}
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
              <Message
                message="admin.calendar.time_zone_description"
                values={{ time_zone: timeZone }}
              />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
        <ConsoleSection.Actions>
          <Suspense fallback={<SkeletonButton className="w-28" />}>
            <LinkButton
              render={
                <Link
                  href={`/calendar?month=${shiftCalendarMonth(month, -1)}`}
                />
              }
              variant="outline"
            >
              <ChevronLeftIcon aria-hidden="true" className="size-4" />
              <Message message="admin.calendar.previous_month" />
            </LinkButton>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-24" />}>
            <LinkButton render={<Link href="/calendar" />} variant="outline">
              <Message message="admin.calendar.this_month" />
            </LinkButton>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-28" />}>
            <LinkButton
              render={
                <Link
                  href={`/calendar?month=${shiftCalendarMonth(month, 1)}`}
                />
              }
              variant="outline"
            >
              <Message message="admin.calendar.next_month" />
              <ChevronRightIcon aria-hidden="true" className="size-4" />
            </LinkButton>
          </Suspense>
        </ConsoleSection.Actions>
      </ConsoleSection.Header>
      {result.ok ? (
        <>
          {result.episodes.length === 0 ? (
            <EmptyState.Root>
              <EmptyState.Heading>
                <EmptyState.Title>
                  <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                    <Message message="admin.calendar.empty_title" />
                  </Suspense>
                </EmptyState.Title>
                <EmptyState.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
                    <Message message="admin.calendar.empty_description" />
                  </Suspense>
                </EmptyState.Description>
              </EmptyState.Heading>
            </EmptyState.Root>
          ) : null}
          <MonthGrid
            days={groupByDay(result.episodes, timeZone)}
            locale={locale}
            month={month}
            reviewRequired={reviewRequired}
            today={today}
          />
        </>
      ) : (
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.calendar.section_error" />
              </Suspense>
            </SectionError.Title>
            <SectionError.Description>
              {result.message}
            </SectionError.Description>
          </SectionError.Heading>
        </SectionError.Root>
      )}
    </ConsoleSection.Root>
  );
};

const CalendarPage = ({ searchParams }: CalendarPageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-32" />}>
              <Message message="admin.calendar.title" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/catalog/episodes#what-goes-out-when">
              <Message message="admin.calendar.title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
            <Message message="admin.calendar.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.calendar.section_error" />
          </Suspense>
        }
      >
        <Suspense fallback={<CalendarSkeleton />}>
          <CalendarContent searchParams={searchParams} />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default CalendarPage;
