import { SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { JsonLd } from "#components/json-ld";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { organizationJsonLd, websiteJsonLd } from "#lib/json-ld";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { pageOpenGraphMetadata } from "#lib/open-graph";
import { getSiteOpenGraphCard } from "#lib/site-open-graph-card";
import { getTenantId } from "#lib/tenant-id";
import { tenantLocaleAlternates } from "#lib/tenant-locale-path";

import { CampaignBannersSection } from "./_components/campaign-banners";
import { ContinueReadingSection } from "./_components/continue-reading-section";
import { FeaturedCreatorsSection } from "./_components/featured-creators-section";
import { FeaturedLabelsSection } from "./_components/featured-labels-section";
import { FeaturedWorkSection } from "./_components/featured-work-section";
import { FreeSeriesSection } from "./_components/free-series-section";
import { GenresSection } from "./_components/genres-section";
import { NewEpisodesSection } from "./_components/new-episodes-section";
import { PopularSeriesSection } from "./_components/popular-series-section";
import { UpdatedSeriesSection } from "./_components/updated-series-section";
import { WeeklyScheduleSection } from "./_components/weekly-schedule-section";

export const generateMetadata = async (): Promise<Metadata> => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [site, t, alternates] = await Promise.all([
    getSiteOpenGraphCard(),
    getMessagesFor(locale),
    tenantLocaleAlternates(tenantId, locale, "/"),
  ]);

  // This page shares a route segment with `(site)/layout.tsx`, so Next.js does
  // not apply that layout's `title.template`. Compose the full tab title here.
  // The card is the site's own, which this page is.
  return {
    ...pageOpenGraphMetadata({ alternates, site, title: site.siteName }),
    alternates,
    title: {
      absolute: `${t("storefront.top.metadata_title")} | ${site.siteName}`,
    },
  };
};

const Page = () => (
  /* Four times the largest space a section keeps inside itself, so a boundary
     reads before its heading does. */
  <div className="mx-auto grid max-w-6xl gap-24 px-6 py-10">
    {/* The site and the tenant behind it, for a search engine. */}
    <Suspense fallback={null}>
      <JsonLd build={websiteJsonLd} />
      <JsonLd build={organizationJsonLd} />
    </Suspense>

    {/* No fallback: a tenant with no campaign on keeps no space for one. */}
    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="storefront.top.campaign_banners_error" />
        </Suspense>
      }
    >
      <Suspense fallback={null}>
        <CampaignBannersSection />
      </Suspense>
    </SectionErrorBoundary>

    <FeaturedWorkSection />
    <ContinueReadingSection />
    <GenresSection />
    <WeeklyScheduleSection />
    <NewEpisodesSection />
    <PopularSeriesSection />
    <FreeSeriesSection />
    <UpdatedSeriesSection />

    <div className="grid gap-24 md:grid-cols-2 md:gap-12">
      <FeaturedLabelsSection />
      <FeaturedCreatorsSection />
    </div>
  </div>
);

export default Page;
