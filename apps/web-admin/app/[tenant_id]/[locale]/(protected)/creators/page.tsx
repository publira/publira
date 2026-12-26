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
import { listCreators } from "#lib/creator";
import {
  cursorPageHrefs,
  DEFAULT_PAGE_SIZE,
  parseCursorSearchParams,
} from "#lib/cursor-page";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getTenantId } from "#lib/tenant-id";

import { CreatorManager } from "./_components/creator-manager";

type CreatorPageProps = PageProps<"/[tenant_id]/[locale]/creators">;

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.creators.title") };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const CreatorManagerData = async ({
  searchParams,
}: Pick<CreatorPageProps, "searchParams">) => {
  const [sp, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const { token } = parseCursorSearchParams(sp);

  const [listResult, canEdit] = await Promise.all([
    listCreators({ token }),
    isSignedInTenantEditor(tenantId),
  ]);

  return (
    <CreatorManager
      canEdit={canEdit}
      {...cursorPageHrefs(listResult)}
      creators={listResult.creators}
      listErrorMessage={listResult.ok ? undefined : listResult.message}
      locale={locale}
      pageSize={DEFAULT_PAGE_SIZE}
    />
  );
};

const CreatorPage = ({ searchParams }: CreatorPageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-40" />}>
              <Message message="admin.creators.title" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/catalog/authors#authors">
              <Message message="admin.creators.title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.creators.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
      <Suspense fallback={null}>
        <TenantEditorOnly>
          <ConsolePage.Actions>
            <Suspense fallback={<SkeletonButton className="w-36" />}>
              <LinkButton
                render={<Link href="/creators/new" />}
                variant="outline"
              >
                <Message message="admin.creators.new_action" />
              </LinkButton>
            </Suspense>
          </ConsolePage.Actions>
        </TenantEditorOnly>
      </Suspense>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <FlashToast keyName="deleted">
        <ClientMessage message="admin.creators.delete.deleted" />
      </FlashToast>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.creators.list_error" />
          </Suspense>
        }
      >
        <Suspense fallback={<Table.Skeleton />}>
          <CreatorManagerData searchParams={searchParams} />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default CreatorPage;
