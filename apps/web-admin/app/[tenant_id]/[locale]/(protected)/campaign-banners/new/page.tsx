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
import {
  TenantEditorRoute,
  TenantRoleRouteSkeleton,
} from "#components/tenant-role-gate";
import { isSignedInTenantEditor } from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getTenantId } from "#lib/tenant-id";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import { CampaignBannerForm } from "../_components/campaign-banner-form";
import { createCampaignBannerAction } from "../_lib/actions";

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isEditor] = await Promise.all([
    getMessages(),
    isSignedInTenantEditor(tenantId),
  ]);

  return {
    title: isEditor
      ? t("admin.campaign_banners.new_title")
      : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const NewCampaignBannerFormSkeleton = () => (
  <div className="grid gap-4">
    <Skeleton className="h-20" />
    <Skeleton className="h-20" />
    <Skeleton className="ml-auto h-10 w-36" />
  </div>
);

const NewCampaignBannerFormData = async () => {
  const tenantId = await getTenantId();
  const timeZone = await readTenantTimeZone(tenantId);

  return (
    <CampaignBannerForm
      action={createCampaignBannerAction}
      tenantId={tenantId}
      timeZone={timeZone}
    />
  );
};

const NewCampaignBannerPage = () => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantEditorRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
                  <Message message="admin.campaign_banners.new_title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/setup/campaign-banners#creating-a-banner">
                  <Message message="admin.campaign_banners.new_title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                <Message message="admin.campaign_banners.new_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
          <ConsolePage.Actions>
            <Suspense fallback={<SkeletonButton className="w-32" />}>
              <LinkButton
                render={<Link href="/campaign-banners" />}
                variant="outline"
              >
                <Message message="admin.campaign_banners.back_to_list" />
              </LinkButton>
            </Suspense>
          </ConsolePage.Actions>
        </ConsolePage.Header>
        <ConsolePage.Content>
          <Suspense fallback={<NewCampaignBannerFormSkeleton />}>
            <NewCampaignBannerFormData />
          </Suspense>
        </ConsolePage.Content>
      </TenantEditorRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default NewCampaignBannerPage;
