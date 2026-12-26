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
import { listAnnouncements } from "#lib/announcement";
import {
  isSignedInTenantEditor,
  redirectToLoginIfSessionRejected,
} from "#lib/auth-session";
import {
  cursorPageHrefs,
  DEFAULT_PAGE_SIZE,
  parseCursorSearchParams,
} from "#lib/cursor-page";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getTenantId } from "#lib/tenant-id";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import { AnnouncementManager } from "./_components/announcement-manager";

type AnnouncementsPageProps = PageProps<"/[tenant_id]/[locale]/announcements">;

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.announcements.title") };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const AnnouncementManagerData = async ({
  searchParams,
}: Pick<AnnouncementsPageProps, "searchParams">) => {
  const [sp, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const { token } = parseCursorSearchParams(sp);

  const [listResult, timeZone, canEdit] = await Promise.all([
    listAnnouncements(tenantId, locale, { token }),
    getTenantDisplayTimeZone(tenantId),
    isSignedInTenantEditor(tenantId),
  ]);

  await redirectToLoginIfSessionRejected(listResult);

  return (
    <AnnouncementManager
      canEdit={canEdit}
      {...cursorPageHrefs(listResult)}
      listErrorMessage={listResult.ok ? undefined : listResult.message}
      announcements={listResult.announcements}
      locale={locale}
      pageSize={DEFAULT_PAGE_SIZE}
      tenantId={tenantId}
      timeZone={timeZone}
    />
  );
};

const AnnouncementsPage = ({ searchParams }: AnnouncementsPageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-24" />}>
              <Message message="admin.announcements.title" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/setup/announcements">
              <Message message="admin.announcements.title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.announcements.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
      <Suspense fallback={null}>
        <TenantEditorOnly>
          <ConsolePage.Actions>
            <Suspense fallback={<SkeletonButton className="w-36" />}>
              <LinkButton
                render={<Link href="/announcements/new" />}
                variant="outline"
              >
                <Message message="admin.announcements.new_action" />
              </LinkButton>
            </Suspense>
          </ConsolePage.Actions>
        </TenantEditorOnly>
      </Suspense>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <FlashToast keyName="delivered">
        <ClientMessage message="admin.announcements.delivered" />
      </FlashToast>
      <FlashToast keyName="scheduled">
        <ClientMessage message="admin.announcements.scheduled" />
      </FlashToast>
      <FlashToast keyName="updated">
        <ClientMessage message="admin.announcements.updated" />
      </FlashToast>
      <FlashToast keyName="deleted">
        <ClientMessage message="admin.announcements.deleted" />
      </FlashToast>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.announcements.list_error" />
          </Suspense>
        }
      >
        <Suspense fallback={<Table.Skeleton />}>
          <AnnouncementManagerData searchParams={searchParams} />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default AnnouncementsPage;
