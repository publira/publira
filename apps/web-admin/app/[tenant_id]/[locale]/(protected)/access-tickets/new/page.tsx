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

import { TicketForm } from "#components/access-ticket-form";
import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  TenantAdminRoute,
  TenantRoleRouteSkeleton,
} from "#components/tenant-role-gate";
import { issueAccessTicketAction } from "#lib/access-ticket-actions";
import { isSignedInTenantAdmin } from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { listAllSeries } from "#lib/series";
import { getTenantId } from "#lib/tenant-id";
import { readTenantTimeZone } from "#lib/tenant-timezone";

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isAdmin] = await Promise.all([
    getMessages(),
    isSignedInTenantAdmin(tenantId),
  ]);

  return {
    title: isAdmin
      ? t("admin.access_tickets.new_title")
      : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const NewAccessTicketFormSkeleton = () => (
  <div className="grid gap-4">
    <Skeleton className="h-20" />
    <Skeleton className="h-20" />
    <Skeleton className="h-20" />
    <Skeleton className="ml-auto h-10 w-36" />
  </div>
);

const NewAccessTicketFormData = async () => {
  const tenantId = await getTenantId();

  const [timeZone, seriesResult] = await Promise.all([
    readTenantTimeZone(tenantId),
    listAllSeries(),
  ]);

  return (
    <TicketForm
      action={issueAccessTicketAction}
      series={seriesResult.series.map((item) => ({
        id: item.id,
        publicId: item.publicId,
        title: item.title,
      }))}
      seriesErrorMessage={seriesResult.ok ? undefined : seriesResult.message}
      tenantId={tenantId}
      timeZone={timeZone}
    />
  );
};

const NewAccessTicketPage = () => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantAdminRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
                  <Message message="admin.access_tickets.new_title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/readers/access-tickets#issuing-a-ticket">
                  <Message message="admin.access_tickets.new_title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
                <Message message="admin.access_tickets.new_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
          <ConsolePage.Actions>
            <Suspense fallback={<SkeletonButton className="w-32" />}>
              <LinkButton
                render={<Link href="/access-tickets" />}
                variant="outline"
              >
                <Message message="admin.access_tickets.back_to_list" />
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
            <Suspense fallback={<NewAccessTicketFormSkeleton />}>
              <NewAccessTicketFormData />
            </Suspense>
          </SectionErrorBoundary>
        </ConsolePage.Content>
      </TenantAdminRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default NewAccessTicketPage;
