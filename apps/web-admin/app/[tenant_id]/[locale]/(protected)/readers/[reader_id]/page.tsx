import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { LinkButton } from "@publira/ui-components/button";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import {
  parseRouteParams,
  routeParamString,
} from "@publira/utils/route-params";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { z } from "zod";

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
import { listComments } from "#lib/comment";
import { DEFAULT_PAGE_SIZE } from "#lib/cursor-page";
import { getMessages } from "#lib/get-messages";
import type { ListFilterIdentifiers } from "#lib/list-filter-target";
import { listFilterKey } from "#lib/list-filter-target";
import { getLocale } from "#lib/locale";
import { listPaymentProviders } from "#lib/payment-settings";
import type { PaymentProvidersResult } from "#lib/payment-settings";
import { listReaderPurchases } from "#lib/purchase";
import { getReader } from "#lib/reader";
import type { GetReaderResult } from "#lib/reader-shared";
import { listReaderSubscriptions } from "#lib/reader-subscription";
import { listReaderWaitFreeStates } from "#lib/reader-wait-free";
import { listAllSeries } from "#lib/series";
import { listSubscriptionPlanNames } from "#lib/subscription-plan";
import { getTenantId } from "#lib/tenant-id";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import { ReaderAccount } from "./_components/reader-account";
import { ReaderComments } from "./_components/reader-comments";
import { ReaderPurchases } from "./_components/reader-purchases";
import { ReaderSubscriptions } from "./_components/reader-subscriptions";
import { ReaderTickets } from "./_components/reader-tickets";
import { ReaderWaitFree } from "./_components/reader-wait-free";
import { isOwnAccount } from "./_lib/own-account";
import { parseReaderPageCursors, readerPageHref } from "./_lib/search-params";

type ReaderDetailPageProps =
  PageProps<"/[tenant_id]/[locale]/readers/[reader_id]">;

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isAdmin] = await Promise.all([
    getMessages(),
    isSignedInTenantAdmin(tenantId),
  ]);

  return {
    title: isAdmin
      ? t("admin.readers.detail_title")
      : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id", "reader_id");

const readerParamsSchema = z.object({
  reader_id: routeParamString(),
});

/**
 * The reader the page is about. Every section addresses the reader by primary
 * key, which only this read answers, so it is made once per request however
 * many sections await it.
 */
const getPageReader = cache(getReader);

/**
 * The reader a list on the page is narrowed to: the primary key the reader
 * read answers. Without the read, the list is asked by the public ID the URL
 * carries, which the API refuses rather than answering every reader's list.
 */
const readerListIdentifiers = (
  readerResult: GetReaderResult,
  publicId: string
): ListFilterIdentifiers =>
  readerResult.ok
    ? { id: readerResult.reader.id, publicId: readerResult.reader.publicId }
    : { id: "", publicId };

/**
 * Each payment provider's name by its id. Without the names a row still says
 * which provider it was, by the id the server stores.
 */
const providerNamesById = (
  result: PaymentProvidersResult
): ReadonlyMap<string, string> =>
  new Map(
    result.ok
      ? result.providers.map((provider) => [provider.id, provider.displayName])
      : []
  );

const AccountSkeleton = () => (
  <ConsoleSection.Root>
    <SkeletonLine className="h-5 w-24" />
    <Skeleton className="h-64" />
  </ConsoleSection.Root>
);

const ListSectionSkeleton = () => (
  <ConsoleSection.Root>
    <SkeletonLine className="h-5 w-24" />
    <Table.Skeleton />
  </ConsoleSection.Root>
);

const ReaderAccountContent = async ({
  params,
}: Pick<ReaderDetailPageProps, "params">) => {
  const [rawParams, tenantId, locale] = await Promise.all([
    params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(readerParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const [result, timeZone] = await Promise.all([
    getPageReader(tenantId, locale, parsedParams.reader_id),
    getTenantDisplayTimeZone(tenantId),
  ]);

  if (!result.ok) {
    if (result.notFound) {
      // Missing or another tenant's reader — never told apart. Renders
      // `(protected)/not-found.tsx` inside the console chrome.
      notFound();
    }

    await redirectToLoginIfSessionRejected(result);

    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.readers.detail_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
        <SectionError.Actions>
          <Suspense fallback={<SkeletonButton className="w-32" />}>
            <LinkButton render={<Link href="/readers" />} variant="outline">
              <Message message="admin.readers.back_to_list" />
            </LinkButton>
          </Suspense>
        </SectionError.Actions>
      </SectionError.Root>
    );
  }

  const ownAccount = await isOwnAccount(tenantId, result.reader.publicId);

  return (
    <ReaderAccount
      locale={locale}
      reader={result.reader}
      ownAccount={ownAccount}
      tenantId={tenantId}
      timeZone={timeZone}
    />
  );
};

const ReaderPurchasesContent = async ({
  params,
  searchParams,
}: Pick<ReaderDetailPageProps, "params" | "searchParams">) => {
  const [rawParams, sp, tenantId, locale] = await Promise.all([
    params,
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(readerParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const cursors = parseReaderPageCursors(sp);

  const [readerResult, timeZone, providersResult] = await Promise.all([
    getPageReader(tenantId, locale, parsedParams.reader_id),
    getTenantDisplayTimeZone(tenantId),
    listPaymentProviders(tenantId, locale),
  ]);

  if (!readerResult.ok && readerResult.notFound) {
    notFound();
  }

  const result = readerResult.ok
    ? await listReaderPurchases(tenantId, locale, readerResult.reader.id, {
        limit: DEFAULT_PAGE_SIZE,
        token: cursors.purchases_token,
      })
    : undefined;

  await redirectToLoginIfSessionRejected(
    readerResult,
    providersResult,
    ...(result ? [result] : [])
  );

  let listErrorMessage: string | undefined;

  if (!readerResult.ok) {
    listErrorMessage = readerResult.message;
  } else if (result && !result.ok) {
    listErrorMessage = result.message;
  }

  return (
    <ReaderPurchases
      listErrorMessage={listErrorMessage}
      locale={locale}
      nextHref={
        result?.nextToken
          ? readerPageHref(cursors, { purchases_token: result.nextToken })
          : undefined
      }
      now={Temporal.Now.instant()}
      pageSize={DEFAULT_PAGE_SIZE}
      previousHref={
        result?.previousToken
          ? readerPageHref(cursors, { purchases_token: result.previousToken })
          : undefined
      }
      providerNames={providerNamesById(providersResult)}
      purchases={result?.purchases ?? []}
      timeZone={timeZone}
    />
  );
};

const ReaderSubscriptionsContent = async ({
  params,
  searchParams,
}: Pick<ReaderDetailPageProps, "params" | "searchParams">) => {
  const [rawParams, sp, tenantId, locale] = await Promise.all([
    params,
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(readerParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const cursors = parseReaderPageCursors(sp);

  const [readerResult, timeZone, providersResult, plansResult] =
    await Promise.all([
      getPageReader(tenantId, locale, parsedParams.reader_id),
      getTenantDisplayTimeZone(tenantId),
      listPaymentProviders(tenantId, locale),
      listSubscriptionPlanNames(),
    ]);

  if (!readerResult.ok && readerResult.notFound) {
    notFound();
  }

  const result = readerResult.ok
    ? await listReaderSubscriptions(tenantId, locale, readerResult.reader.id, {
        limit: DEFAULT_PAGE_SIZE,
        token: cursors.subscriptions_token,
      })
    : undefined;

  await redirectToLoginIfSessionRejected(
    readerResult,
    providersResult,
    ...(result ? [result] : [])
  );

  let listErrorMessage: string | undefined;

  if (!readerResult.ok) {
    listErrorMessage = readerResult.message;
  } else if (result && !result.ok) {
    listErrorMessage = result.message;
  }

  // A subscription names its plan and its provider itself, so without either
  // list the row loses only the link and the provider's display name.
  return (
    <ReaderSubscriptions
      listErrorMessage={listErrorMessage}
      locale={locale}
      nextHref={
        result?.nextToken
          ? readerPageHref(cursors, { subscriptions_token: result.nextToken })
          : undefined
      }
      now={Temporal.Now.instant()}
      pageSize={DEFAULT_PAGE_SIZE}
      planPublicIds={
        new Map(plansResult.plans.map((plan) => [plan.id, plan.publicId]))
      }
      previousHref={
        result?.previousToken
          ? readerPageHref(cursors, {
              subscriptions_token: result.previousToken,
            })
          : undefined
      }
      providerNames={providerNamesById(providersResult)}
      subscriptions={result?.subscriptions ?? []}
      timeZone={timeZone}
    />
  );
};

const ReaderTicketsContent = async ({
  params,
  searchParams,
}: Pick<ReaderDetailPageProps, "params" | "searchParams">) => {
  const [rawParams, sp, tenantId, locale] = await Promise.all([
    params,
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(readerParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const cursors = parseReaderPageCursors(sp);

  const [readerResult, timeZone, seriesResult] = await Promise.all([
    getPageReader(tenantId, locale, parsedParams.reader_id),
    getTenantDisplayTimeZone(tenantId),
    listAllSeries(),
  ]);

  if (!readerResult.ok && readerResult.notFound) {
    notFound();
  }

  const reader = readerListIdentifiers(readerResult, parsedParams.reader_id);

  const result = await listAccessTickets(tenantId, locale, {
    limit: DEFAULT_PAGE_SIZE,
    token: cursors.tickets_token,
    userId: listFilterKey(reader),
  });

  await redirectToLoginIfSessionRejected(readerResult, result);

  // A ticket is issued to the primary key only the reader read answers, so
  // without that read the list stands, narrowed by the public ID the URL
  // carries, and nothing can be issued from it.
  return (
    <ReaderTickets
      listErrorMessage={result.ok ? undefined : result.message}
      locale={locale}
      name={
        readerResult.ok
          ? readerResult.reader.name || readerResult.reader.email
          : parsedParams.reader_id
      }
      nextHref={
        result.nextToken
          ? readerPageHref(cursors, { tickets_token: result.nextToken })
          : undefined
      }
      pageSize={DEFAULT_PAGE_SIZE}
      previousHref={
        result.previousToken
          ? readerPageHref(cursors, { tickets_token: result.previousToken })
          : undefined
      }
      readerId={readerResult.ok ? readerResult.reader.id : undefined}
      series={seriesResult.series.map((item) => ({
        id: item.id,
        publicId: item.publicId,
        title: item.title,
      }))}
      seriesErrorMessage={seriesResult.ok ? undefined : seriesResult.message}
      tenantId={tenantId}
      tickets={result.tickets}
      timeZone={timeZone}
    />
  );
};

const ReaderWaitFreeContent = async ({
  params,
  searchParams,
}: Pick<ReaderDetailPageProps, "params" | "searchParams">) => {
  const [rawParams, sp, tenantId, locale] = await Promise.all([
    params,
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(readerParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const cursors = parseReaderPageCursors(sp);

  const [readerResult, timeZone] = await Promise.all([
    getPageReader(tenantId, locale, parsedParams.reader_id),
    getTenantDisplayTimeZone(tenantId),
  ]);

  if (!readerResult.ok) {
    if (readerResult.notFound) {
      notFound();
    }

    await redirectToLoginIfSessionRejected(readerResult);

    return (
      <ReaderWaitFree
        listErrorMessage={readerResult.message}
        locale={locale}
        pageSize={DEFAULT_PAGE_SIZE}
        states={[]}
        timeZone={timeZone}
      />
    );
  }

  const result = await listReaderWaitFreeStates(
    tenantId,
    locale,
    readerResult.reader.id,
    { limit: DEFAULT_PAGE_SIZE, token: cursors.wait_free_token }
  );

  await redirectToLoginIfSessionRejected(result);

  return (
    <ReaderWaitFree
      listErrorMessage={result.ok ? undefined : result.message}
      locale={locale}
      nextHref={
        result.nextToken
          ? readerPageHref(cursors, { wait_free_token: result.nextToken })
          : undefined
      }
      pageSize={DEFAULT_PAGE_SIZE}
      previousHref={
        result.previousToken
          ? readerPageHref(cursors, { wait_free_token: result.previousToken })
          : undefined
      }
      states={result.states}
      timeZone={timeZone}
    />
  );
};

const ReaderCommentsContent = async ({
  params,
  searchParams,
}: Pick<ReaderDetailPageProps, "params" | "searchParams">) => {
  const [rawParams, sp, tenantId, locale] = await Promise.all([
    params,
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(readerParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const cursors = parseReaderPageCursors(sp);

  const [readerResult, timeZone] = await Promise.all([
    getPageReader(tenantId, locale, parsedParams.reader_id),
    getTenantDisplayTimeZone(tenantId),
  ]);

  const reader = readerListIdentifiers(readerResult, parsedParams.reader_id);

  const result = await listComments(tenantId, locale, {
    authorId: listFilterKey(reader),
    limit: DEFAULT_PAGE_SIZE,
    token: cursors.token,
  });

  await redirectToLoginIfSessionRejected(readerResult, result);

  return (
    <ReaderComments
      comments={result.comments}
      listErrorMessage={result.ok ? undefined : result.message}
      locale={locale}
      nextHref={
        result.nextToken
          ? readerPageHref(cursors, { token: result.nextToken })
          : undefined
      }
      pageSize={DEFAULT_PAGE_SIZE}
      previousHref={
        result.previousToken
          ? readerPageHref(cursors, { token: result.previousToken })
          : undefined
      }
      tenantId={tenantId}
      timeZone={timeZone}
    />
  );
};

const ReaderDetailPage = ({ params, searchParams }: ReaderDetailPageProps) => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantAdminRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-32" />}>
                  <Message message="admin.readers.detail_title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/readers/accounts#the-reader-page">
                  <Message message="admin.readers.detail_title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
                <Message message="admin.readers.detail_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
          <ConsolePage.Actions>
            <Suspense fallback={<SkeletonButton className="w-32" />}>
              <LinkButton render={<Link href="/readers" />} variant="outline">
                <Message message="admin.readers.back_to_list" />
              </LinkButton>
            </Suspense>
          </ConsolePage.Actions>
        </ConsolePage.Header>
        <ConsolePage.Content>
          <FlashToast keyName="suspended">
            <ClientMessage message="admin.readers.suspended" />
          </FlashToast>
          <FlashToast keyName="unsuspended">
            <ClientMessage message="admin.readers.unsuspended" />
          </FlashToast>
          <FlashToast keyName="birth_date_updated">
            <ClientMessage message="admin.readers.birth_date_updated" />
          </FlashToast>
          <FlashToast keyName="icon_removed">
            <ClientMessage message="admin.readers.icon_removed" />
          </FlashToast>
          <FlashToast keyName="mfa_removed">
            <ClientMessage message="admin.readers.mfa_removed" />
          </FlashToast>
          <ConsoleSection.Stack>
            <SectionErrorBoundary
              title={
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="admin.readers.detail_error" />
                </Suspense>
              }
            >
              <Suspense fallback={<AccountSkeleton />}>
                <ReaderAccountContent params={params} />
              </Suspense>
            </SectionErrorBoundary>
            <SectionErrorBoundary
              title={
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="admin.readers.purchases_error" />
                </Suspense>
              }
            >
              <Suspense fallback={<ListSectionSkeleton />}>
                <ReaderPurchasesContent
                  params={params}
                  searchParams={searchParams}
                />
              </Suspense>
            </SectionErrorBoundary>
            <SectionErrorBoundary
              title={
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="admin.readers.subscriptions_error" />
                </Suspense>
              }
            >
              <Suspense fallback={<ListSectionSkeleton />}>
                <ReaderSubscriptionsContent
                  params={params}
                  searchParams={searchParams}
                />
              </Suspense>
            </SectionErrorBoundary>
            <SectionErrorBoundary
              title={
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="admin.readers.tickets_error" />
                </Suspense>
              }
            >
              <Suspense fallback={<ListSectionSkeleton />}>
                <ReaderTicketsContent
                  params={params}
                  searchParams={searchParams}
                />
              </Suspense>
            </SectionErrorBoundary>
            <SectionErrorBoundary
              title={
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="admin.readers.wait_free_error" />
                </Suspense>
              }
            >
              <Suspense fallback={<ListSectionSkeleton />}>
                <ReaderWaitFreeContent
                  params={params}
                  searchParams={searchParams}
                />
              </Suspense>
            </SectionErrorBoundary>
            <SectionErrorBoundary
              title={
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="admin.readers.comments_error" />
                </Suspense>
              }
            >
              <Suspense fallback={<ListSectionSkeleton />}>
                <ReaderCommentsContent
                  params={params}
                  searchParams={searchParams}
                />
              </Suspense>
            </SectionErrorBoundary>
          </ConsoleSection.Stack>
        </ConsolePage.Content>
      </TenantAdminRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default ReaderDetailPage;
