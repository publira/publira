import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import { Suspense } from "react";

import { ClientMessage } from "#components/client-message";
import { ConsoleHelpLink } from "#components/console-help-link";
import { FlashToast } from "#components/flash-toast";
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
import { DEFAULT_PAGE_SIZE } from "#lib/cursor-page";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { buildQueryString } from "#lib/query-string";
import { listReaders } from "#lib/reader";
import { getTenantId } from "#lib/tenant-id";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import { ReaderFilterForm } from "./_components/reader-filter-form";
import { ReaderManager } from "./_components/reader-manager";
import { parseReaderFilters } from "./_lib/search-params";
import type { ReaderFilters } from "./_lib/search-params";

type ReadersPageProps = PageProps<"/[tenant_id]/[locale]/readers">;

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isAdmin] = await Promise.all([
    getMessages(),
    isSignedInTenantAdmin(tenantId),
  ]);

  return {
    title: isAdmin ? t("admin.readers.title") : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const ReadersSkeleton = () => (
  <ConsoleSection.Stack>
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <Skeleton className="h-16 md:col-span-2" />
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
    </div>
    <Table.Skeleton />
  </ConsoleSection.Stack>
);

/**
 * Query-only href for one page of the list. A cursor names a row of the list
 * it was issued for, so the search and the status travel with it.
 */
const readerPageHref = (filters: ReaderFilters, token: string) =>
  buildQueryString({ q: filters.query, status: filters.status, token });

const ReadersContent = async ({
  searchParams,
}: Pick<ReadersPageProps, "searchParams">) => {
  const [sp, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const filters = parseReaderFilters(sp);

  const [result, timeZone] = await Promise.all([
    listReaders(tenantId, locale, {
      limit: DEFAULT_PAGE_SIZE,
      query: filters.query,
      status: filters.status,
      token: filters.token,
    }),
    getTenantDisplayTimeZone(tenantId),
  ]);

  await redirectToLoginIfSessionRejected(result);

  return (
    <ConsoleSection.Stack>
      <ReaderFilterForm filters={filters} locale={locale} />
      <ReaderManager
        filtered={Boolean(filters.query || filters.status)}
        listErrorMessage={result.ok ? undefined : result.message}
        locale={locale}
        nextHref={
          result.nextToken
            ? readerPageHref(filters, result.nextToken)
            : undefined
        }
        pageSize={DEFAULT_PAGE_SIZE}
        previousHref={
          result.previousToken
            ? readerPageHref(filters, result.previousToken)
            : undefined
        }
        readers={result.readers}
        timeZone={timeZone}
      />
    </ConsoleSection.Stack>
  );
};

const ReadersPage = ({ searchParams }: ReadersPageProps) => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantAdminRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-32" />}>
                  <Message message="admin.readers.title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/readers/accounts">
                  <Message message="admin.readers.title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
                <Message message="admin.readers.page_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
        </ConsolePage.Header>
        <ConsolePage.Content>
          <FlashToast keyName="deleted">
            <ClientMessage message="admin.readers.deleted" />
          </FlashToast>
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.readers.list_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<ReadersSkeleton />}>
              <ReadersContent searchParams={searchParams} />
            </Suspense>
          </SectionErrorBoundary>
        </ConsolePage.Content>
      </TenantAdminRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default ReadersPage;
