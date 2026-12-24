import type { Locale } from "@publira/i18n";
import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { LinkButton } from "@publira/ui-components/button";
import { FormMessage } from "@publira/ui-components/form-message";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { DEFAULT_TIME_ZONE } from "@publira/utils";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  TenantAdminRoute,
  TenantRoleRouteSkeleton,
} from "#components/tenant-role-gate";
import { TimeZoneFallbackNotice } from "#components/time-zone-unavailable";
import {
  isSignedInTenantAdmin,
  redirectToLoginIfSessionRejected,
} from "#lib/auth-session";
import {
  EXPORT_TOO_LARGE_PARAM,
  parseExportTooLarge,
} from "#lib/export-too-large";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import {
  getRoyaltyClosePolicy,
  listRoyaltyStatements,
  previewRoyaltyStatement,
} from "#lib/royalties";
import type { PreviewRoyaltyStatementResult } from "#lib/royalties";
import {
  currentRoyaltyPeriod,
  defaultOpenRoyaltyPeriod,
  royaltyCloseState,
} from "#lib/royalty-period";
import type { RoyaltyClosePolicy } from "#lib/royalty-period";
import { getTenantId } from "#lib/tenant-id";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import { OpenMonth } from "./_components/open-month";
import { PeriodPicker } from "./_components/period-picker";
import { parseOpenMonthSearchParams } from "./_lib/search-params";

type RoyaltiesPageProps = PageProps<"/[tenant_id]/[locale]/royalties">;

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isAdmin] = await Promise.all([
    getMessages(),
    isSignedInTenantAdmin(tenantId),
  ]);

  return {
    title: isAdmin ? t("admin.royalties.title") : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const OpenMonthSkeleton = () => (
  <ConsoleSection.Stack>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-48" />
      <Skeleton className="h-24" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-32" />
      <Table.Skeleton />
    </ConsoleSection.Root>
  </ConsoleSection.Stack>
);

const LoadError = ({ message }: { message: string }) => (
  <SectionError.Root>
    <SectionError.Heading>
      <SectionError.Title>
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="admin.royalties.open.section_error" />
        </Suspense>
      </SectionError.Title>
      <SectionError.Description>{message}</SectionError.Description>
    </SectionError.Heading>
  </SectionError.Root>
);

/** Why the provisional CSV asked for came back here instead of downloading. */
const ExportNotice = ({
  tooLarge,
  unavailable,
}: {
  /** The most lines one file holds, or `0` when the month fits in one. */
  tooLarge: number;
  unavailable: boolean;
}) => {
  if (tooLarge) {
    return (
      <FormMessage variant="destructive">
        <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
          <Message
            message="admin.royalties.export.provisional_too_large"
            values={{ max_rows: tooLarge }}
          />
        </Suspense>
      </FormMessage>
    );
  }

  if (unavailable) {
    return (
      <FormMessage variant="destructive">
        <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
          <Message message="admin.royalties.export.provisional_unavailable" />
        </Suspense>
      </FormMessage>
    );
  }

  return null;
};

/**
 * The preview of `period`, or why there is none: a month that is already closed
 * or not started yet points at the closed statements instead.
 */
const PreviewContent = ({
  children,
  locale,
  period,
  policy,
  preview,
  tenantId,
  timeZone,
}: {
  children: ReactNode;
  locale: Locale;
  period: string;
  policy: RoyaltyClosePolicy;
  preview: PreviewRoyaltyStatementResult;
  tenantId: string;
  timeZone: string;
}) => {
  if (preview.ok) {
    const zone = preview.timeZone || timeZone;

    return (
      <OpenMonth
        closeState={royaltyCloseState(period, policy, zone, preview.endsAt)}
        creatorSubtotals={preview.creatorSubtotals}
        currency={preview.currency}
        endsAt={preview.endsAt}
        lines={preview.lines}
        locale={locale}
        period={period}
        startsAt={preview.startsAt}
        tenantId={tenantId}
        timeZone={zone}
        totals={preview.totals}
        withholdingRateBps={preview.withholdingRateBps}
      >
        {children}
      </OpenMonth>
    );
  }

  if (!preview.notOpen) {
    return <LoadError message={preview.message} />;
  }

  return (
    <SectionError.Root>
      <SectionError.Heading>
        <SectionError.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.royalties.open.not_open_title" />
          </Suspense>
        </SectionError.Title>
        <SectionError.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.royalties.open.not_open_description" />
          </Suspense>
        </SectionError.Description>
      </SectionError.Heading>
      <SectionError.Actions>
        <Suspense fallback={<SkeletonButton className="w-32" />}>
          <LinkButton
            render={<Link href="/royalties/statements" />}
            variant="outline"
          >
            <Message message="admin.royalties.statements_link" />
          </LinkButton>
        </Suspense>
      </SectionError.Actions>
    </SectionError.Root>
  );
};

const OpenMonthContent = async ({
  searchParams,
}: Pick<RoyaltiesPageProps, "searchParams">) => {
  const [sp, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const { export_unavailable: exportUnavailable, period: requested } =
    parseOpenMonthSearchParams(sp);

  const [tenantTimeZone, policyResult, latestResult] = await Promise.all([
    readTenantTimeZone(tenantId),
    getRoyaltyClosePolicy(tenantId, locale),
    listRoyaltyStatements(tenantId, locale, { limit: 1 }),
  ]);

  await redirectToLoginIfSessionRejected(policyResult);
  await redirectToLoginIfSessionRejected(latestResult);

  if (!policyResult.ok) {
    return <LoadError message={policyResult.message} />;
  }

  if (!latestResult.ok) {
    return <LoadError message={latestResult.message} />;
  }

  // Without the tenant's zone "this month" still has to be read somewhere; the
  // notice below says where.
  const timeZone = tenantTimeZone ?? DEFAULT_TIME_ZONE;
  const currentPeriod = currentRoyaltyPeriod(timeZone);

  const period =
    requested !== "" && requested <= currentPeriod
      ? requested
      : defaultOpenRoyaltyPeriod(
          latestResult.statements[0]?.period,
          currentPeriod
        );

  const preview = await previewRoyaltyStatement(tenantId, locale, period);
  await redirectToLoginIfSessionRejected(preview);

  return (
    <ConsoleSection.Stack>
      {tenantTimeZone ? null : <TimeZoneFallbackNotice />}
      <PeriodPicker maxPeriod={currentPeriod} period={period} />
      <PreviewContent
        locale={locale}
        period={period}
        policy={policyResult.policy}
        preview={preview}
        tenantId={tenantId}
        timeZone={timeZone}
      >
        <ExportNotice
          tooLarge={parseExportTooLarge(sp[EXPORT_TOO_LARGE_PARAM])}
          unavailable={exportUnavailable}
        />
      </PreviewContent>
    </ConsoleSection.Stack>
  );
};

const RoyaltiesPage = ({ searchParams }: RoyaltiesPageProps) => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantAdminRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-32" />}>
                  <Message message="admin.royalties.title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/reports-and-royalties#reading-the-open-month">
                  <Message message="admin.royalties.title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
                <Message message="admin.royalties.page_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
          <ConsolePage.Actions>
            <Suspense fallback={<SkeletonButton className="w-32" />}>
              <LinkButton
                render={<Link href="/royalties/statements" />}
                variant="outline"
              >
                <Message message="admin.royalties.statements_link" />
              </LinkButton>
            </Suspense>
            <Suspense fallback={<SkeletonButton className="w-32" />}>
              <LinkButton
                render={<Link href="/royalties/settings" />}
                variant="outline"
              >
                <Message message="admin.royalties.close_settings_link" />
              </LinkButton>
            </Suspense>
          </ConsolePage.Actions>
        </ConsolePage.Header>
        <ConsolePage.Content>
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.royalties.open.section_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<OpenMonthSkeleton />}>
              <OpenMonthContent searchParams={searchParams} />
            </Suspense>
          </SectionErrorBoundary>
        </ConsolePage.Content>
      </TenantAdminRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default RoyaltiesPage;
