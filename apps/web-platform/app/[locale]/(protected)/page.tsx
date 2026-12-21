import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { LinkButton } from "@publira/ui-components/button";
import * as FigureLine from "@publira/ui-components/figure-line";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getPlatformDashboardSummary } from "#lib/dashboard";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getPlatformDisplayTimeZone } from "#lib/platform-settings";

import { RecentEventRows } from "./_components/recent-event-rows";
import { SetupStatusSection } from "./_components/setup-status";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.dashboard.title") };
};

const recentEventsLimit = 6;

/** As many rows as the events read asks for, so nothing moves when it lands. */
const EVENTS_SKELETON_ROWS = recentEventsLimit;

/** The heading of the events section, whether or not the events arrived. */
const EventsHeading = () => (
  <div className="grid gap-1">
    <h2 className="text-xl leading-tight font-medium text-foreground">
      <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
        <Message message="platform.dashboard.events_title" />
      </Suspense>
    </h2>
    <p className="text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
        <Message message="platform.dashboard.events_description" />
      </Suspense>
    </p>
  </div>
);

/**
 * The same geometry the figures and the events land in: four pairs on one
 * line, then rows under a rule.
 */
const DashboardSkeleton = () => (
  <div className="grid gap-10">
    <FigureLine.Root>
      {(["s1", "s2", "s3", "s4"] as const).map((key) => (
        <FigureLine.Figure key={key}>
          <FigureLine.Label>
            <SkeletonLine className="h-4 w-28" />
          </FigureLine.Label>
          <FigureLine.Value>
            <SkeletonLine className="h-6 w-10" />
          </FigureLine.Value>
        </FigureLine.Figure>
      ))}
    </FigureLine.Root>
    <section className="grid gap-4">
      <EventsHeading />
      <div className="divide-y divide-border border-t-2 border-border">
        {Array.from({ length: EVENTS_SKELETON_ROWS }, (_, index) => (
          <div className="py-3" key={index}>
            <Skeleton className="h-5 w-full" />
          </div>
        ))}
      </div>
    </section>
  </div>
);

const DashboardContent = async () => {
  // Timestamps follow the platform default time zone, not the host's or the
  // browser's, so every operator reads the same wall clock.
  const [locale, result, timeZone] = await Promise.all([
    getLocale(),
    getPlatformDashboardSummary({ recentEventsLimit }),
    getPlatformDisplayTimeZone(),
  ]);

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="platform.dashboard.load_failed" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const { summary } = result;

  return (
    <div className="grid gap-10">
      <FigureLine.Root>
        <FigureLine.Figure>
          <FigureLine.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="platform.dashboard.stats.total_label" />
            </Suspense>
          </FigureLine.Label>
          <FigureLine.Value>{summary.totalTenants}</FigureLine.Value>
        </FigureLine.Figure>
        <FigureLine.Figure>
          <FigureLine.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="platform.dashboard.stats.active_label" />
            </Suspense>
          </FigureLine.Label>
          <FigureLine.Value>{summary.activeTenants}</FigureLine.Value>
        </FigureLine.Figure>
        <FigureLine.Figure>
          <FigureLine.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="platform.dashboard.stats.suspended_label" />
            </Suspense>
          </FigureLine.Label>
          <FigureLine.Value>{summary.suspendedTenants}</FigureLine.Value>
        </FigureLine.Figure>
        <FigureLine.Figure>
          <FigureLine.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
              <Message message="platform.dashboard.stats.pending_label" />
            </Suspense>
          </FigureLine.Label>
          <FigureLine.Value>{summary.pendingEndUsers}</FigureLine.Value>
        </FigureLine.Figure>
      </FigureLine.Root>

      <section className="grid gap-4">
        <EventsHeading />
        <Table.Root>
          <Table.Header>
            <Table.Row>
              <Table.Head>
                <Suspense fallback={<SkeletonLine className="h-4 w-14" />}>
                  <Message message="platform.dashboard.columns.event" />
                </Suspense>
              </Table.Head>
              <Table.Head>
                <Suspense fallback={<SkeletonLine className="h-4 w-14" />}>
                  <Message message="platform.dashboard.columns.target" />
                </Suspense>
              </Table.Head>
              <Table.Head className="w-52">
                <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                  <Message message="platform.dashboard.columns.at" />
                </Suspense>
              </Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {summary.recentEvents.length === 0 ? (
              <Table.EmptyRow colSpan={3}>
                <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
                  <Message message="platform.dashboard.empty_events" />
                </Suspense>
              </Table.EmptyRow>
            ) : (
              <RecentEventRows
                events={summary.recentEvents}
                locale={locale}
                timeZone={timeZone}
              />
            )}
          </Table.Body>
        </Table.Root>
      </section>
    </div>
  );
};

const Page = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-8 w-72" />}>
              <Message message="platform.dashboard.heading" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/platform-console">
              <Message message="platform.dashboard.heading" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.dashboard.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
      <ConsolePage.Actions>
        <Suspense fallback={<SkeletonButton className="w-36" />}>
          <LinkButton render={<Link href="/audit-logs" />} variant="outline">
            <Message message="platform.dashboard.view_audit" />
          </LinkButton>
        </Suspense>
        <Suspense fallback={<SkeletonButton className="w-36" />}>
          <LinkButton render={<Link href="/tenants" />}>
            <Message message="platform.dashboard.view_tenants" />
          </LinkButton>
        </Suspense>
      </ConsolePage.Actions>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <ConsoleSection.Stack>
        <SetupStatusSection />
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
              <Message message="platform.dashboard.load_failed" />
            </Suspense>
          }
        >
          <Suspense fallback={<DashboardSkeleton />}>
            <DashboardContent />
          </Suspense>
        </SectionErrorBoundary>
      </ConsoleSection.Stack>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default Page;
