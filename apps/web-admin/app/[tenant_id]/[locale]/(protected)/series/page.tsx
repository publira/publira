import * as ConsolePage from "@publira/layouts/admin/console-page";
import { LinkButton } from "@publira/ui-components/button";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ClientMessage } from "#components/client-message";
import { ConsoleHelpLink } from "#components/console-help-link";
import { FlashToast } from "#components/flash-toast";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { TenantEditorOnly } from "#components/tenant-role-gate";
import { isSignedInTenantEditor } from "#lib/auth-session";
import { DEFAULT_PAGE_SIZE } from "#lib/cursor-page";
import { getMessages } from "#lib/get-messages";
import { listAllLabels } from "#lib/label";
import { getLocale } from "#lib/locale";
import { getTenantCurrency } from "#lib/public-api";
import { buildQueryString } from "#lib/query-string";
import { listSeries } from "#lib/series";
import { getTenantId } from "#lib/tenant-id";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import { SeriesImportDialog } from "./_components/series-import-dialog";
import { SeriesManager } from "./_components/series-manager";
import { parseSeriesFilters } from "./_lib/search-params";

type SeriesPageProps = PageProps<"/[tenant_id]/[locale]/series">;

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.series.title") };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

/**
 * A manifest's prices are in the tenant's currency, so the import stays out
 * while that cannot be read.
 */
const SeriesImportAction = async () => {
  const tenantId = await getTenantId();
  const currency = await getTenantCurrency(tenantId);

  return currency ? (
    <SeriesImportDialog currency={currency} tenantId={tenantId} />
  ) : null;
};

const SeriesManagerData = async ({
  searchParams,
}: Pick<SeriesPageProps, "searchParams">) => {
  const [sp, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const filters = parseSeriesFilters(sp);

  const [listResult, labelsResult, timeZone, canEdit] = await Promise.all([
    listSeries({
      ageRating: filters.ageRating || undefined,
      labelId: filters.labelId || undefined,
      query: filters.query || undefined,
      status: filters.status || undefined,
      token: filters.token,
    }),
    listAllLabels(),
    getTenantDisplayTimeZone(tenantId),
    isSignedInTenantEditor(tenantId),
  ]);

  const pageHref = (token: string): string | undefined =>
    token
      ? buildQueryString({
          age_rating: filters.ageRating,
          label_id: filters.labelId,
          q: filters.query,
          status: filters.status,
          token,
        })
      : undefined;

  return (
    <SeriesManager
      canEdit={canEdit}
      filters={filters}
      labels={
        labelsResult.ok
          ? labelsResult.labels.map(({ id, name }) => ({ id, name }))
          : null
      }
      listErrorMessage={listResult.ok ? undefined : listResult.message}
      locale={locale}
      nextHref={pageHref(listResult.nextToken)}
      now={Temporal.Now.instant()}
      pageSize={DEFAULT_PAGE_SIZE}
      previousHref={pageHref(listResult.previousToken)}
      series={listResult.series}
      timeZone={timeZone}
    />
  );
};

const SeriesPage = ({ searchParams }: SeriesPageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-40" />}>
              <Message message="admin.series.title" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/catalog/series">
              <Message message="admin.series.title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.series.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
      <Suspense fallback={null}>
        <TenantEditorOnly>
          <ConsolePage.Actions>
            <div className="flex flex-wrap gap-2">
              <Suspense fallback={<SkeletonButton className="w-32" />}>
                <LinkButton
                  render={<Link href="/series/new" />}
                  variant="outline"
                >
                  <Message message="admin.series.new_action" />
                </LinkButton>
              </Suspense>
              <Suspense fallback={null}>
                <SeriesImportAction />
              </Suspense>
            </div>
          </ConsolePage.Actions>
        </TenantEditorOnly>
      </Suspense>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <FlashToast keyName="deleted">
        <ClientMessage message="admin.series.delete.deleted" />
      </FlashToast>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.series.list_error" />
          </Suspense>
        }
      >
        <Suspense fallback={<Table.Skeleton />}>
          <SeriesManagerData searchParams={searchParams} />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default SeriesPage;
