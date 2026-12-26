import * as ConsolePage from "@publira/layouts/admin/console-page";
import { Button, LinkButton } from "@publira/ui-components/button";
import * as Drawer from "@publira/ui-components/drawer";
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

import { ClientMessage } from "#components/client-message";
import { ConsoleHelpLink } from "#components/console-help-link";
import { FlashToast } from "#components/flash-toast";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  TenantAdminRoute,
  TenantRoleRouteSkeleton,
} from "#components/tenant-role-gate";
import { UrlDrawer } from "#components/url-drawer";
import {
  isSignedInTenantAdmin,
  redirectToLoginIfSessionRejected,
} from "#lib/auth-session";
import { DEFAULT_PAGE_SIZE } from "#lib/cursor-page";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { listPromotionCodes } from "#lib/promotion-code";
import { getTenantId } from "#lib/tenant-id";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import { PromotionCodeDetail } from "./_components/promotion-code-detail";
import { PromotionCodeList } from "./_components/promotion-code-list";
import {
  parsePromotionCodeParams,
  promotionCodeListQuery,
} from "./_lib/search-params";

type PromotionCodesPageProps =
  PageProps<"/[tenant_id]/[locale]/promotion-codes">;

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isAdmin] = await Promise.all([
    getMessages(),
    isSignedInTenantAdmin(tenantId),
  ]);

  return {
    title: isAdmin
      ? t("admin.promotion_codes.title")
      : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const PromotionCodeDetailSkeleton = () => (
  <div className="grid gap-3">
    <SkeletonLine className="h-6 w-32" />
    <Skeleton className="h-64 w-full" />
  </div>
);

const PromotionCodesContent = async ({
  searchParams,
}: Pick<PromotionCodesPageProps, "searchParams">) => {
  const [sp, tenantId] = await Promise.all([searchParams, getTenantId()]);
  const params = parsePromotionCodeParams(sp);

  const [locale, timeZone] = await Promise.all([
    getLocale(),
    readTenantTimeZone(tenantId),
  ]);

  const now = Temporal.Now.instant();

  const result = await listPromotionCodes(tenantId, locale, {
    token: params.token,
  });

  await redirectToLoginIfSessionRejected(result);

  return (
    <div className="grid gap-6">
      <PromotionCodeList
        codes={result.codes}
        detailHref={(codeId) =>
          promotionCodeListQuery({ code: codeId, token: params.token })
        }
        listErrorMessage={result.ok ? undefined : result.message}
        locale={locale}
        nextHref={
          result.nextToken
            ? promotionCodeListQuery({ token: result.nextToken })
            : undefined
        }
        now={now}
        pageSize={DEFAULT_PAGE_SIZE}
        previousHref={
          result.previousToken
            ? promotionCodeListQuery({ token: result.previousToken })
            : undefined
        }
        timeZone={timeZone ?? DEFAULT_TIME_ZONE}
      />
      {params.code ? (
        <UrlDrawer
          closeHref={promotionCodeListQuery({ token: params.token })}
          key={params.code}
        >
          <Drawer.Header>
            <Drawer.Title className="text-lg font-semibold">
              <Suspense fallback={<SkeletonLine className="h-6 w-32" />}>
                {params.edit ? (
                  <Message message="admin.promotion_codes.edit_title" />
                ) : (
                  <Message message="admin.promotion_codes.detail_title" />
                )}
              </Suspense>
            </Drawer.Title>
            <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
              <Drawer.Close
                render={<Button size="sm" type="button" variant="outline" />}
              >
                <Message message="admin.promotion_codes.close" />
              </Drawer.Close>
            </Suspense>
          </Drawer.Header>
          <Suspense fallback={<PromotionCodeDetailSkeleton />}>
            <PromotionCodeDetail
              locale={locale}
              now={now}
              params={params}
              tenantId={tenantId}
              timeZone={timeZone}
            />
          </Suspense>
        </UrlDrawer>
      ) : null}
    </div>
  );
};

const PromotionCodesPage = ({ searchParams }: PromotionCodesPageProps) => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantAdminRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-40" />}>
                  <Message message="admin.promotion_codes.title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/selling-episodes#promotion-codes">
                  <Message message="admin.promotion_codes.title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
                <Message message="admin.promotion_codes.page_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
          <ConsolePage.Actions>
            <Suspense fallback={<SkeletonButton className="w-44" />}>
              <LinkButton render={<Link href="/promotion-codes/new" />}>
                <Message message="admin.promotion_codes.new_action" />
              </LinkButton>
            </Suspense>
          </ConsolePage.Actions>
        </ConsolePage.Header>
        <ConsolePage.Content>
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.promotion_codes.list_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<Table.Skeleton />}>
              <PromotionCodesContent searchParams={searchParams} />
            </Suspense>
          </SectionErrorBoundary>
        </ConsolePage.Content>
        <FlashToast>
          <ClientMessage message="admin.promotion_codes.created" />
        </FlashToast>
        <FlashToast keyName="saved">
          <ClientMessage message="admin.promotion_codes.saved" />
        </FlashToast>
        <FlashToast keyName="deleted">
          <ClientMessage message="admin.promotion_codes.deleted" />
        </FlashToast>
      </TenantAdminRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default PromotionCodesPage;
