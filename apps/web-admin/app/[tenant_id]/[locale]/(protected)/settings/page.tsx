import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import { searchParamEnum } from "@publira/utils/search-params";
import type { SearchParamValue } from "@publira/utils/search-params";
import type { Metadata } from "next";
import { Suspense } from "react";
import { z } from "zod";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { isTenantAdminRole } from "#lib/admin-auth";
import type { AdminCurrentUser } from "#lib/admin-auth";
import {
  redirectToLoginIfSessionRejected,
  verifyAdminSession,
} from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { listPublishedPages } from "#lib/page";
import { getTenantSiteSettingsTabs } from "#lib/site-settings";
import { getTenantAgeVerification } from "#lib/tenant-age-verification";
import { getTenantCommentSettings } from "#lib/tenant-comment-settings";
import { getTenantCrawlerSettings } from "#lib/tenant-crawler-settings";
import { getTenantCreatorPageSettings } from "#lib/tenant-creator-page-settings";
import { getTenantEmailRejectionSettings } from "#lib/tenant-email-rejection-settings";
import type { TenantEmailRejectionSettingsResult } from "#lib/tenant-email-rejection-settings";
import { getTenantEpisodeReviewSettings } from "#lib/tenant-episode-review-settings";
import { getTenantId } from "#lib/tenant-id";
import { getTenantLegalPages } from "#lib/tenant-legal-pages";
import { getTenantLocales } from "#lib/tenant-locales";
import type { GetTenantLocalesResult } from "#lib/tenant-locales";
import { getTenantSignUpSettings } from "#lib/tenant-sign-up-settings";
import { getTenantSiteVerification } from "#lib/tenant-site-verification";
import type { TenantSiteVerificationResult } from "#lib/tenant-site-verification";
import { getTenantTaxSettings } from "#lib/tenant-tax-settings";
import type { TenantTaxSettingsResult } from "#lib/tenant-tax-settings";
import {
  getTenantDisplayTimeZone,
  getTenantTimezone,
} from "#lib/tenant-timezone";
import type { GetTenantTimezoneResult } from "#lib/tenant-timezone";

import { SettingsTabNav } from "./_components/settings-tab-nav";
import { SiteSettingsForm } from "./_components/site-settings-form";
import { TenantAgeVerificationForm } from "./_components/tenant-age-verification-form";
import { TenantCommentSettingsForm } from "./_components/tenant-comment-settings-form";
import { TenantCrawlerSettingsForm } from "./_components/tenant-crawler-settings-form";
import { TenantCreatorPageSettingsForm } from "./_components/tenant-creator-page-settings-form";
import { TenantEmailRejectionForm } from "./_components/tenant-email-rejection-form";
import { TenantEpisodeReviewSettingsForm } from "./_components/tenant-episode-review-settings-form";
import { TenantLegalPagesForm } from "./_components/tenant-legal-pages-form";
import { TenantLocalesForm } from "./_components/tenant-locales-form";
import { TenantSignUpSettingsForm } from "./_components/tenant-sign-up-settings-form";
import { TenantSiteVerificationForm } from "./_components/tenant-site-verification-form";
import { TenantTaxSettingsForm } from "./_components/tenant-tax-settings-form";
import { TenantTimezoneForm } from "./_components/tenant-timezone-form";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.settings.basic_title") };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

interface SettingsPageProps {
  searchParams: Promise<{ locale?: SearchParamValue }>;
}

/**
 * The language whose copy the **Public site display** card edits. Absent, or
 * naming a locale this build does not serve or the site does not offer, it is
 * the default language.
 */
const settingsSearchParamsSchema = z.object({
  locale: searchParamEnum(getLocales(), { fallback: "" }),
});

/** The site copy card's tabs, which wait for the languages the site offers. */
const readSiteSettingsTabs = async ({
  locale,
  localesPromise,
  searchParams,
  tenantId,
}: SettingsPageProps & {
  locale: Locale;
  localesPromise: Promise<GetTenantLocalesResult>;
  tenantId: string;
}) => {
  const [tenantLocales, rawSearchParams] = await Promise.all([
    localesPromise,
    searchParams,
  ]);

  return getTenantSiteSettingsTabs({
    locale,
    tenantId,
    requestedLocale:
      settingsSearchParamsSchema.parse(rawSearchParams).locale || undefined,
    tenantLocales: tenantLocales.ok ? tenantLocales : null,
  });
};

const SettingsFormsSkeleton = () => (
  <ConsoleSection.Stack>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-10" />
      <Skeleton className="h-24" />
      <Skeleton className="h-10" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-32" />
      <Skeleton className="h-10" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-32" />
      <Skeleton className="h-10" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-12" />
      <Skeleton className="h-12" />
      <Skeleton className="h-12" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-10" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-32" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-12" />
      <Skeleton className="h-12" />
      <Skeleton className="h-12" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-48" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-48" />
      <Skeleton className="h-10" />
      <Skeleton className="h-40" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-32" />
      <Skeleton className="h-10" />
      <Skeleton className="h-24" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-40" />
      <Skeleton className="h-10" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-48" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
    </ConsoleSection.Root>
    <ConsoleSection.Root>
      <SkeletonLine className="h-5 w-40" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
      <Skeleton className="h-10" />
    </ConsoleSection.Root>
  </ConsoleSection.Stack>
);

/**
 * The API answers the email rejection setting to a tenant administrator alone,
 * so anyone else is shown the card read-only without asking it.
 */
const readEmailRejectionSettings = async (
  tenantId: string,
  locale: Locale,
  currentUser: Promise<AdminCurrentUser>
): Promise<TenantEmailRejectionSettingsResult | null> => {
  const { role } = await currentUser;

  return isTenantAdminRole(role)
    ? getTenantEmailRejectionSettings(tenantId, locale)
    : null;
};

/** The card's saved state, or what it says about the read that failed. */
const emailRejectionFormState = (
  result: TenantEmailRejectionSettingsResult | null
) =>
  result?.ok
    ? {
        disposableDomainListAvailable: result.disposableDomainListAvailable,
        initialSettings: result.settings,
      }
    : { loadErrorMessage: result?.message };

/**
 * The API answers the verification codes to a tenant administrator alone, so
 * anyone else is shown the card read-only without asking it.
 */
const readSiteVerification = async (
  tenantId: string,
  locale: Locale,
  currentUser: Promise<AdminCurrentUser>
): Promise<TenantSiteVerificationResult | null> => {
  const { role } = await currentUser;

  return isTenantAdminRole(role)
    ? getTenantSiteVerification(tenantId, locale)
    : null;
};

/** The card's saved codes, or what it says about the read that failed. */
const siteVerificationFormState = (
  result: TenantSiteVerificationResult | null
) =>
  result?.ok
    ? { initialSiteVerification: result.siteVerification }
    : { loadErrorMessage: result?.message };

/** The card's saved settings, or what it says about the read that failed. */
const timezoneFormState = (result: GetTenantTimezoneResult) =>
  result.ok
    ? { initialTimezone: result.timezone }
    : { loadErrorMessage: result.message };

const taxSettingsFormState = (result: TenantTaxSettingsResult) =>
  result.ok
    ? { initialSettings: result.settings }
    : { loadErrorMessage: result.message };

const SettingsForms = async ({ searchParams }: SettingsPageProps) => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);
  const currentUserPromise = verifyAdminSession(tenantId);
  const localesPromise = getTenantLocales(tenantId, locale);

  const [
    settingsResult,
    timezoneResult,
    localesResult,
    commentSettingsResult,
    episodeReviewSettingsResult,
    creatorPageSettingsResult,
    ageVerificationResult,
    legalPagesResult,
    publishedPagesResult,
    currentUser,
    signUpSettingsResult,
    emailRejectionResult,
    crawlerSettingsResult,
    siteVerificationResult,
    taxSettingsResult,
    displayTimeZone,
  ] = await Promise.all([
    readSiteSettingsTabs({ locale, localesPromise, searchParams, tenantId }),
    getTenantTimezone(tenantId, locale),
    localesPromise,
    getTenantCommentSettings(tenantId, locale),
    getTenantEpisodeReviewSettings(tenantId, locale),
    getTenantCreatorPageSettings(tenantId, locale),
    getTenantAgeVerification(tenantId, locale),
    getTenantLegalPages(tenantId, locale),
    listPublishedPages(tenantId, locale),
    currentUserPromise,
    getTenantSignUpSettings(tenantId, locale),
    readEmailRejectionSettings(tenantId, locale, currentUserPromise),
    getTenantCrawlerSettings(tenantId, locale),
    readSiteVerification(tenantId, locale, currentUserPromise),
    getTenantTaxSettings(tenantId, locale),
    getTenantDisplayTimeZone(tenantId),
  ]);

  await redirectToLoginIfSessionRejected(
    settingsResult,
    commentSettingsResult,
    episodeReviewSettingsResult,
    creatorPageSettingsResult,
    ageVerificationResult,
    legalPagesResult,
    publishedPagesResult,
    signUpSettingsResult,
    crawlerSettingsResult,
    taxSettingsResult,
    // Read for a tenant administrator alone, and null for anyone else.
    ...[emailRejectionResult, siteVerificationResult].filter(
      (result) => result !== null
    )
  );

  const canEdit = isTenantAdminRole(currentUser.role);

  return (
    <ConsoleSection.Stack>
      {settingsResult.ok ? (
        <SiteSettingsForm
          canEdit={canEdit}
          tabs={settingsResult}
          tenantId={tenantId}
        />
      ) : (
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.settings.section_error" />
              </Suspense>
            </SectionError.Title>
            <SectionError.Description>
              {settingsResult.message}
            </SectionError.Description>
          </SectionError.Heading>
        </SectionError.Root>
      )}

      <TenantTimezoneForm
        canEdit={canEdit}
        tenantId={tenantId}
        {...timezoneFormState(timezoneResult)}
      />

      <TenantLocalesForm
        canEdit={canEdit}
        initialLocales={localesResult.ok ? localesResult : undefined}
        loadErrorMessage={localesResult.ok ? undefined : localesResult.message}
        tenantId={tenantId}
      />

      <TenantCommentSettingsForm
        canEdit={canEdit}
        initialSettings={
          commentSettingsResult.ok ? commentSettingsResult : undefined
        }
        loadErrorMessage={
          commentSettingsResult.ok ? undefined : commentSettingsResult.message
        }
        tenantId={tenantId}
      />

      <TenantEpisodeReviewSettingsForm
        canEdit={canEdit}
        initialEpisodeReviewRequired={
          episodeReviewSettingsResult.ok
            ? episodeReviewSettingsResult.episodeReviewRequired
            : undefined
        }
        loadErrorMessage={
          episodeReviewSettingsResult.ok
            ? undefined
            : episodeReviewSettingsResult.message
        }
        tenantId={tenantId}
      />

      <TenantCreatorPageSettingsForm
        canEdit={canEdit}
        initialSettings={
          creatorPageSettingsResult.ok ? creatorPageSettingsResult : undefined
        }
        loadErrorMessage={
          creatorPageSettingsResult.ok
            ? undefined
            : creatorPageSettingsResult.message
        }
        tenantId={tenantId}
      />

      <TenantAgeVerificationForm
        canEdit={canEdit}
        initialAgeVerification={
          ageVerificationResult.ok
            ? ageVerificationResult.ageVerification
            : undefined
        }
        loadErrorMessage={
          ageVerificationResult.ok ? undefined : ageVerificationResult.message
        }
        tenantId={tenantId}
      />

      <TenantLegalPagesForm
        canEdit={canEdit}
        initialPages={legalPagesResult.ok ? legalPagesResult.pages : undefined}
        loadErrorMessage={
          legalPagesResult.ok ? undefined : legalPagesResult.message
        }
        // Only a tenant admin can choose a page here, so a list that could not
        // be read is not worth reporting next to controls nobody else can use.
        pagesErrorMessage={
          canEdit && !publishedPagesResult.ok
            ? publishedPagesResult.message
            : undefined
        }
        publishedPages={
          publishedPagesResult.ok
            ? publishedPagesResult.pages.map((page) => ({
                pageId: page.id,
                slug: page.slug,
                title: page.title,
              }))
            : []
        }
        tenantId={tenantId}
      />

      <TenantSignUpSettingsForm
        canEdit={canEdit}
        {...(signUpSettingsResult.ok
          ? { initialSettings: signUpSettingsResult.settings }
          : { loadErrorMessage: signUpSettingsResult.message })}
        tenantId={tenantId}
      />

      <TenantEmailRejectionForm
        canEdit={canEdit}
        tenantId={tenantId}
        {...emailRejectionFormState(emailRejectionResult)}
      />

      <TenantCrawlerSettingsForm
        canEdit={canEdit}
        {...(crawlerSettingsResult.ok
          ? {
              initialSettings: crawlerSettingsResult.settings,
              knownCrawlers: crawlerSettingsResult.knownCrawlers,
            }
          : { loadErrorMessage: crawlerSettingsResult.message })}
        tenantId={tenantId}
      />

      <TenantSiteVerificationForm
        canEdit={canEdit}
        tenantId={tenantId}
        {...siteVerificationFormState(siteVerificationResult)}
      />

      <TenantTaxSettingsForm
        canEdit={canEdit}
        locale={locale}
        tenantId={tenantId}
        timeZone={displayTimeZone}
        {...taxSettingsFormState(taxSettingsResult)}
      />
    </ConsoleSection.Stack>
  );
};

const SettingsPage = ({ searchParams }: SettingsPageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-24" />}>
              <Message message="admin.settings.title" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/setup/settings#general">
              <Message message="admin.settings.basic_title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.basic_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <div className="grid gap-6">
        <Suspense fallback={<SkeletonLine className="h-9 w-96" />}>
          <SettingsTabNav current="basic" />
        </Suspense>
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.settings.section_error" />
            </Suspense>
          }
        >
          <Suspense fallback={<SettingsFormsSkeleton />}>
            <SettingsForms searchParams={searchParams} />
          </Suspense>
        </SectionErrorBoundary>
      </div>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default SettingsPage;
