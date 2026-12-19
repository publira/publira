import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { redirectToLogin } from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { listMyPurchases } from "#lib/purchases";
import { getTenantDisplayTimeZone, getTenantSiteInfo } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

import { PurchaseLibrary } from "./_components/purchase-library";
import {
  defaultPurchasesPageSize,
  parsePurchasesSearchParams,
  purchasesListHref,
} from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("storefront.library.title") };
};

type PurchaseLibraryPageProps = PageProps<"/[tenant_id]/[locale]/my/library">;

const PurchaseLibrarySkeleton = () => (
  <section className="border border-border bg-card p-6">
    <Skeleton className="h-6 w-24" />
    <Skeleton className="mt-4 h-44 w-full" />
  </section>
);

const PurchaseLibraryData = async ({
  searchParams,
}: Pick<PurchaseLibraryPageProps, "searchParams">) => {
  const [resolvedSearchParams, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const { downloadFailed, token } =
    parsePurchasesSearchParams(resolvedSearchParams);

  const [result, timeZone, tenant] = await Promise.all([
    listMyPurchases(tenantId, {
      limit: defaultPurchasesPageSize,
      locale,
      token,
    }),
    getTenantDisplayTimeZone(tenantId),
    getTenantSiteInfo(tenantId),
  ]);

  if (!result.ok && result.requiresSignIn) {
    await redirectToLogin(locale, purchasesListHref(token), tenantId);
  }

  return (
    <PurchaseLibrary
      downloadFailed={downloadFailed}
      issuer={tenant?.invoice ?? {}}
      listErrorMessage={result.ok ? undefined : result.message}
      locale={locale}
      nextToken={result.nextToken}
      previousToken={result.previousToken}
      purchases={result.purchases}
      timeZone={timeZone}
      token={token}
    />
  );
};

const PurchaseLibraryPage = ({ searchParams }: PurchaseLibraryPageProps) => (
  <div className="space-y-6 px-4 py-6 sm:px-6 lg:px-8">
    <section className="border border-border bg-card p-6">
      <h1 className="text-xl font-semibold">
        <Suspense fallback={<SkeletonLine className="h-6 w-32" />}>
          <Message message="storefront.library.title" />
        </Suspense>
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="storefront.library.description" />
        </Suspense>
      </p>
    </section>
    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="storefront.library.list_error" />
        </Suspense>
      }
    >
      <Suspense fallback={<PurchaseLibrarySkeleton />}>
        <PurchaseLibraryData searchParams={searchParams} />
      </Suspense>
    </SectionErrorBoundary>
  </div>
);

export default PurchaseLibraryPage;
