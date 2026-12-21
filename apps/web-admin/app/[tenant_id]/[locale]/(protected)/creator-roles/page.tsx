import * as ConsolePage from "@publira/layouts/admin/console-page";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { isSignedInTenantEditor } from "#lib/auth-session";
import { listCreatorRoles } from "#lib/creator-roles";
import { getMessages } from "#lib/get-messages";
import { getTenantId } from "#lib/tenant-id";

import { CreatorRoleManager } from "./_components/creator-role-manager";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.creator_roles.title") };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const CreatorRoleManagerSkeleton = () => (
  <div className="grid gap-6">
    <div className="grid gap-4">
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-10" />
    </div>
    <div className="grid gap-4">
      <SkeletonLine className="h-5 w-32" />
      <div className="grid gap-3">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
    </div>
  </div>
);

const CreatorRoleManagerData = async () => {
  const tenantId = await getTenantId();

  const [listResult, canEdit] = await Promise.all([
    listCreatorRoles(),
    isSignedInTenantEditor(tenantId),
  ]);

  return (
    <CreatorRoleManager
      canEdit={canEdit}
      creatorRoles={listResult.creatorRoles}
      listErrorMessage={listResult.ok ? undefined : listResult.message}
      tenantId={tenantId}
    />
  );
};

const CreatorRolesPage = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-40" />}>
              <Message message="admin.creator_roles.title" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/catalog/authors#author-roles">
              <Message message="admin.creator_roles.title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.creator_roles.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.creator_roles.list_error" />
          </Suspense>
        }
      >
        <Suspense fallback={<CreatorRoleManagerSkeleton />}>
          <CreatorRoleManagerData />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default CreatorRolesPage;
