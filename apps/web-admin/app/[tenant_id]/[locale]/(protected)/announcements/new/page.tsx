import * as ConsolePage from "@publira/layouts/admin/console-page";
import { LinkButton } from "@publira/ui-components/button";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  TenantEditorRoute,
  TenantRoleRouteSkeleton,
} from "#components/tenant-role-gate";
import { isSignedInTenantEditor } from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getTenantId } from "#lib/tenant-id";

import { AnnouncementFormData } from "../_components/announcement-form-data";
import { createAnnouncementAction } from "../_lib/actions";

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isEditor] = await Promise.all([
    getMessages(),
    isSignedInTenantEditor(tenantId),
  ]);

  return {
    title: isEditor
      ? t("admin.announcements.new_title")
      : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const AnnouncementFormSkeleton = () => (
  <div className="grid gap-4">
    <Skeleton className="h-10" />
    <Skeleton className="h-28" />
    <Skeleton className="h-20" />
    <Skeleton className="ml-auto h-10 w-32" />
  </div>
);

const NewAnnouncementFormData = async () => (
  <AnnouncementFormData
    action={createAnnouncementAction}
    tenantId={await getTenantId()}
  />
);

const NewAnnouncementPage = () => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantEditorRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
                  <Message message="admin.announcements.new_title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/setup/announcements#creating-an-announcement">
                  <Message message="admin.announcements.new_title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
                <Message message="admin.announcements.new_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
          <ConsolePage.Actions>
            <Suspense fallback={<SkeletonButton className="w-32" />}>
              <LinkButton
                render={<Link href="/announcements" />}
                variant="outline"
              >
                <Message message="admin.announcements.back_to_list" />
              </LinkButton>
            </Suspense>
          </ConsolePage.Actions>
        </ConsolePage.Header>
        <ConsolePage.Content>
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.common.form_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<AnnouncementFormSkeleton />}>
              <NewAnnouncementFormData />
            </Suspense>
          </SectionErrorBoundary>
        </ConsolePage.Content>
      </TenantEditorRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default NewAnnouncementPage;
