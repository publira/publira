import * as ConsolePage from "@publira/layouts/admin/console-page";
import { LinkButton } from "@publira/ui-components/button";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import {
  parseRouteParams,
  routeParamString,
} from "@publira/utils/route-params";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { ClientMessage } from "#components/client-message";
import { ConsoleHelpLink } from "#components/console-help-link";
import { EyeCatchAspectImages } from "#components/eye-catch/aspect-images";
import { FlashToast } from "#components/flash-toast";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  canWriteCatalogue,
  TenantEditorFieldset,
} from "#components/tenant-role-gate";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { getCampaignBanner } from "#lib/campaign-banner";
import { campaignBannerNameIssue } from "#lib/campaign-banner-name";
import { parseEditTab } from "#lib/edit-tab-search-params";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getTenantId } from "#lib/tenant-id";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import { CampaignBannerForm } from "../_components/campaign-banner-form";
import { CampaignBannerImageForm } from "../_components/campaign-banner-image-form";
import { CampaignBannerTabNav } from "../_components/campaign-banner-tab-nav";
import {
  updateCampaignBannerAction,
  uploadCampaignBannerAspectImageAction,
} from "../_lib/actions";

interface EditCampaignBannerPageProps {
  params: Promise<{
    campaign_banner_id: string;
    tenant_id: string;
  }>;
  searchParams: Promise<{
    tab?: string;
  }>;
}

const editCampaignBannerParamsSchema = z.object({
  campaign_banner_id: routeParamString(),
});

export const generateMetadata = async (): Promise<Metadata> => {
  const [t, canWrite] = await Promise.all([getMessages(), canWriteCatalogue()]);

  return {
    title: canWrite
      ? t("admin.campaign_banners.edit_title")
      : t("admin.campaign_banners.view_title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id", "campaign_banner_id");

const EditCampaignBannerFormSkeleton = () => (
  <div className="grid gap-4">
    <Skeleton className="h-20" />
    <Skeleton className="h-20" />
    <Skeleton className="ml-auto h-10 w-36" />
  </div>
);

const resolveActiveTab = async (
  searchParams: EditCampaignBannerPageProps["searchParams"]
): Promise<"basic" | "eye-catch"> => parseEditTab(await searchParams);

const EditCampaignBannerTitle = async ({
  searchParams,
}: Pick<EditCampaignBannerPageProps, "searchParams">) => {
  const [activeTab, canWrite] = await Promise.all([
    resolveActiveTab(searchParams),
    canWriteCatalogue(),
  ]);

  if (activeTab === "eye-catch") {
    return canWrite ? (
      <Message message="admin.campaign_banners.image_title" />
    ) : (
      <Message message="admin.campaign_banners.image_view_title" />
    );
  }

  return canWrite ? (
    <Message message="admin.campaign_banners.edit_title" />
  ) : (
    <Message message="admin.campaign_banners.view_title" />
  );
};

const EditCampaignBannerDescription = async ({
  searchParams,
}: Pick<EditCampaignBannerPageProps, "searchParams">) => {
  const [activeTab, canWrite] = await Promise.all([
    resolveActiveTab(searchParams),
    canWriteCatalogue(),
  ]);

  if (activeTab === "eye-catch") {
    return canWrite ? (
      <Message message="admin.campaign_banners.image_description" />
    ) : (
      <Message message="admin.campaign_banners.image_view_description" />
    );
  }

  return canWrite ? (
    <Message message="admin.campaign_banners.edit_description" />
  ) : (
    <Message message="admin.campaign_banners.view_description" />
  );
};

const EditCampaignBannerTabNav = async ({
  params,
  searchParams,
}: EditCampaignBannerPageProps) => {
  const [rawParams, activeTab] = await Promise.all([
    params,
    resolveActiveTab(searchParams),
  ]);

  const parsedParams = parseRouteParams(
    editCampaignBannerParamsSchema,
    rawParams
  );

  if (!parsedParams) {
    notFound();
  }

  return (
    <CampaignBannerTabNav
      campaignBannerId={parsedParams.campaign_banner_id}
      current={activeTab}
    />
  );
};

const EditCampaignBannerFormData = async ({
  params,
  searchParams,
}: EditCampaignBannerPageProps) => {
  const [rawParams, activeTab, tenantId, locale] = await Promise.all([
    params,
    resolveActiveTab(searchParams),
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(
    editCampaignBannerParamsSchema,
    rawParams
  );

  if (!parsedParams) {
    notFound();
  }

  const [result, timeZone] = await Promise.all([
    getCampaignBanner(
      { publicId: parsedParams.campaign_banner_id, tenantId },
      locale
    ),
    readTenantTimeZone(tenantId),
  ]);

  if (!result.ok) {
    if (result.notFound) {
      // Missing, or another tenant's banner — never told apart. Renders
      // `(protected)/not-found.tsx` inside the console chrome.
      notFound();
    }

    await redirectToLoginIfSessionRejected(result);

    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Message message="admin.campaign_banners.detail_error" />
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
        <SectionError.Actions>
          <LinkButton
            render={<Link href="/campaign-banners" />}
            variant="outline"
          >
            <Message message="admin.campaign_banners.back_to_list" />
          </LinkButton>
        </SectionError.Actions>
      </SectionError.Root>
    );
  }

  if (activeTab === "eye-catch") {
    return (
      // Both cards hold the picked file and the chosen ratio in local state,
      // so the tab is keyed by the banner it belongs to: moving to another
      // banner remounts it rather than leaving that state behind.
      <div className="grid gap-6" key={result.banner.publicId}>
        <CampaignBannerImageForm banner={result.banner} tenantId={tenantId} />
        <EyeCatchAspectImages
          entity="campaign_banner"
          id={result.banner.id}
          tenantId={tenantId}
          uploadAction={uploadCampaignBannerAspectImageAction}
          variants={result.banner.imageVariants}
        />
      </div>
    );
  }

  return (
    <CampaignBannerForm
      action={updateCampaignBannerAction}
      initialBanner={result.banner}
      key={result.banner.publicId}
      nameIssue={campaignBannerNameIssue(
        result.banner,
        result.others,
        Temporal.Now.instant()
      )}
      tenantId={tenantId}
      timeZone={timeZone}
    />
  );
};

const EditCampaignBannerPage = ({
  params,
  searchParams,
}: EditCampaignBannerPageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-64" />}>
              <EditCampaignBannerTitle searchParams={searchParams} />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/setup/campaign-banners">
              <Message message="admin.campaign_banners.edit_title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <EditCampaignBannerDescription searchParams={searchParams} />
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
      <FlashToast>
        <ClientMessage message="admin.campaign_banners.created" />
      </FlashToast>
      <div className="grid gap-6">
        <Suspense fallback={<SkeletonLine className="h-9 w-56" />}>
          <EditCampaignBannerTabNav
            params={params}
            searchParams={searchParams}
          />
        </Suspense>
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.campaign_banners.detail_error" />
            </Suspense>
          }
        >
          <Suspense fallback={<EditCampaignBannerFormSkeleton />}>
            <TenantEditorFieldset>
              <EditCampaignBannerFormData
                params={params}
                searchParams={searchParams}
              />
            </TenantEditorFieldset>
          </Suspense>
        </SectionErrorBoundary>
      </div>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default EditCampaignBannerPage;
