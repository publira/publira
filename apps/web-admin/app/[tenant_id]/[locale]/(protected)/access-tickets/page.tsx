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
import {
  TenantAdminRoute,
  TenantRoleRouteSkeleton,
} from "#components/tenant-role-gate";
import { listAccessTickets } from "#lib/access-ticket";
import {
  isSignedInTenantAdmin,
  redirectToLoginIfSessionRejected,
} from "#lib/auth-session";
import { DEFAULT_PAGE_SIZE } from "#lib/cursor-page";
import { getMessages } from "#lib/get-messages";
import {
  listFilterKey,
  resolveReaderFilter,
  resolveSeriesEpisodeFilter,
} from "#lib/list-filter-target";
import { getLocale } from "#lib/locale";
import { buildQueryString } from "#lib/query-string";
import { getTenantId } from "#lib/tenant-id";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import { TicketFilterForm } from "./_components/ticket-filter-form";
import { TicketManager } from "./_components/ticket-manager";
import { parseAccessTicketFilters } from "./_lib/search-params";
import type { AccessTicketFilters } from "./_lib/search-params";

type AccessTicketsPageProps = PageProps<"/[tenant_id]/[locale]/access-tickets">;

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isAdmin] = await Promise.all([
    getMessages(),
    isSignedInTenantAdmin(tenantId),
  ]);

  return {
    title: isAdmin
      ? t("admin.access_tickets.title")
      : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const accessTicketFilterQuery = (
  filters: AccessTicketFilters,
  token?: string
) =>
  buildQueryString({
    active: filters.active ? "1" : undefined,
    episode: filters.episode,
    series: filters.series,
    user: filters.user,
    user_public_id: filters.userPublicId,
    token,
  });

const TicketManagerData = async ({
  searchParams,
}: Pick<AccessTicketsPageProps, "searchParams">) => {
  const [sp, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const filters = parseAccessTicketFilters(sp);

  const [target, readerTarget, timeZone] = await Promise.all([
    resolveSeriesEpisodeFilter({
      episode: filters.episode,
      series: filters.series,
    }),
    resolveReaderFilter(tenantId, locale, filters.user, filters.userPublicId),
    getTenantDisplayTimeZone(tenantId),
  ]);

  const listResult = await listAccessTickets(tenantId, locale, {
    activeOnly: filters.active,
    episodeId: listFilterKey(target.episodeFilter),
    token: filters.token,
    userId: listFilterKey(readerTarget.filter),
  });

  await redirectToLoginIfSessionRejected(listResult);

  return (
    <div className="grid gap-6">
      <TicketFilterForm
        filters={filters}
        locale={locale}
        readerTarget={readerTarget}
        target={target}
        tenantId={tenantId}
      />
      <TicketManager
        listErrorMessage={listResult.ok ? undefined : listResult.message}
        locale={locale}
        nextHref={
          listResult.nextToken
            ? accessTicketFilterQuery(filters, listResult.nextToken)
            : undefined
        }
        pageSize={DEFAULT_PAGE_SIZE}
        previousHref={
          listResult.previousToken
            ? accessTicketFilterQuery(filters, listResult.previousToken)
            : undefined
        }
        tenantId={tenantId}
        tickets={listResult.tickets}
        timeZone={timeZone}
      />
    </div>
  );
};

const AccessTicketsPage = ({ searchParams }: AccessTicketsPageProps) => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantAdminRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
                  <Message message="admin.access_tickets.title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/readers/access-tickets">
                  <Message message="admin.access_tickets.title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
                <Message message="admin.access_tickets.page_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
          <ConsolePage.Actions>
            <Suspense fallback={<SkeletonButton className="w-36" />}>
              <LinkButton
                render={<Link href="/access-tickets/new" />}
                variant="outline"
              >
                <Message message="admin.access_tickets.new_action" />
              </LinkButton>
            </Suspense>
          </ConsolePage.Actions>
        </ConsolePage.Header>
        <ConsolePage.Content>
          <FlashToast>
            <ClientMessage message="admin.access_tickets.issued" />
          </FlashToast>
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.access_tickets.list_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<Table.Skeleton />}>
              <TicketManagerData searchParams={searchParams} />
            </Suspense>
          </SectionErrorBoundary>
        </ConsolePage.Content>
      </TenantAdminRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default AccessTicketsPage;
