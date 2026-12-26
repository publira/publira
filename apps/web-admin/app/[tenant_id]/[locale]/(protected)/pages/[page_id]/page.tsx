import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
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
import {
  searchParamCursorToken,
  searchParamEnum,
} from "@publira/utils/search-params";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { ClientMessage } from "#components/client-message";
import { ConsoleHelpLink } from "#components/console-help-link";
import { FlashToast } from "#components/flash-toast";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  canWriteCatalogue,
  TenantAdminOnly,
  TenantEditorFieldset,
} from "#components/tenant-role-gate";
import { TranslationTabs } from "#components/translation-tabs";
import {
  isSignedInTenantAdmin,
  redirectToLoginIfSessionRejected,
} from "#lib/auth-session";
import { DEFAULT_PAGE_SIZE } from "#lib/cursor-page";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import {
  getLatestPageVersion,
  getPage,
  listPageTranslations,
  listPageVersions,
} from "#lib/page";
import { getTenantId } from "#lib/tenant-id";
import { getTenantLegalPages } from "#lib/tenant-legal-pages";
import { findTenantLocales } from "#lib/tenant-locales";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";
import { resolveTranslationLocales } from "#lib/translation-locales";

import { PageWorkspace } from "../_components/page-workspace";
import {
  addPageTranslationAction,
  deletePageAction,
  deletePageTranslationAction,
  publishVersionAction,
  readPageVersionAction,
  rollbackVersionAction,
  savePageAction,
  unpublishPageAction,
} from "../_lib/actions";
import { pageEditPath, pageVersionsPageHref } from "../page-types";
import { PageDeleteDialog } from "./_components/page-delete-dialog";
import { PageTranslationAddForm } from "./_components/page-translation-add-form";
import { PageTranslationDeleteButton } from "./_components/page-translation-delete-button";

interface EditPagePageProps {
  params: Promise<{
    page_id: string;
    tenant_id: string;
  }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const editPageParamsSchema = z.object({
  page_id: routeParamString(),
});

/**
 * The translation to show, and the page of its history. Absent, or naming a
 * locale this build does not serve or the site does not offer, the translation
 * is the one {@link resolveTranslationLocales} picks.
 */
const editPageSearchParamsSchema = z.object({
  locale: searchParamEnum(getLocales(), { fallback: "" }),
  token: searchParamCursorToken(),
});

export const generateMetadata = async (): Promise<Metadata> => {
  const [t, canWrite] = await Promise.all([getMessages(), canWriteCatalogue()]);

  return {
    title: canWrite ? t("admin.pages.edit_title") : t("admin.pages.view_title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id", "page_id");

const PageWorkspaceSkeleton = () => (
  <ConsoleSection.Stack>
    <Skeleton className="h-[520px]" />
    <Skeleton className="h-72" />
  </ConsoleSection.Stack>
);

const PageLoadError = ({ message }: { message: string }) => (
  <SectionError.Root>
    <SectionError.Heading>
      <SectionError.Title>
        <Message message="admin.pages.detail_error" />
      </SectionError.Title>
      <SectionError.Description>{message}</SectionError.Description>
    </SectionError.Heading>
    <SectionError.Actions>
      <LinkButton render={<Link href="/pages" />} variant="outline">
        <Message message="admin.pages.back_to_list" />
      </LinkButton>
    </SectionError.Actions>
  </SectionError.Root>
);

/**
 * Whether publishing this page can ask readers to agree to it again: it is the
 * page the tenant names as its terms of service or privacy policy, and the
 * member of staff is a tenant admin, the one role the API lets ask. A failed
 * read of the nomination leaves **Publish** as it is everywhere else, which
 * publishes a correction.
 */
const canAskReadersToAgree = async (
  tenantId: string,
  pageId: string,
  locale: Locale
): Promise<boolean> => {
  if (!(await isSignedInTenantAdmin(tenantId))) {
    return false;
  }

  const legalPages = await getTenantLegalPages(tenantId, locale);

  return (
    legalPages.ok &&
    [legalPages.pages.termsPage, legalPages.pages.privacyPage].some(
      (page) => page?.pageId === pageId
    )
  );
};

const PageWorkspaceData = async ({
  params,
  searchParams,
}: EditPagePageProps) => {
  const [rawParams, rawSearchParams, tenantId, locale] = await Promise.all([
    params,
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(editPageParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const { page_id: pageId } = parsedParams;

  const searchParamsResult = editPageSearchParamsSchema.parse(rawSearchParams);
  const requestedLocale = searchParamsResult.locale || undefined;

  const [translationsResult, tenantLocales] = await Promise.all([
    listPageTranslations({ pageId, tenantId }, locale),
    findTenantLocales(tenantId),
  ]);

  if (!translationsResult.ok) {
    if (translationsResult.notFound) {
      // Missing, another tenant's page, or an id the URL could never address —
      // never told apart. Renders `(protected)/not-found.tsx` inside the
      // console chrome.
      notFound();
    }

    await redirectToLoginIfSessionRejected(translationsResult);

    return <PageLoadError message={translationsResult.message} />;
  }

  const translatedLocales = translationsResult.translations.map(
    (translation) => translation.locale
  );

  const { locales, shownLocale, visibleLocales } = resolveTranslationLocales({
    requestedLocale,
    tenantLocales,
    translatedLocales,
  });

  const hrefFor = (code: Locale) => pageEditPath(pageId, code);

  if (shownLocale && !visibleLocales.includes(shownLocale)) {
    return (
      <ConsoleSection.Stack>
        <TranslationTabs
          hrefFor={hrefFor}
          locales={locales}
          selectedLocale={shownLocale}
          translatedLocales={visibleLocales}
        />
        <PageTranslationAddForm
          action={addPageTranslationAction}
          pageId={pageId}
          tenantId={tenantId}
          translationLocale={shownLocale}
        />
      </ConsoleSection.Stack>
    );
  }

  const translation = { pageId, tenantId, translationLocale: shownLocale };

  const [
    pageResult,
    versionsResult,
    latestResult,
    timeZone,
    asksReadersToAgree,
    t,
  ] = await Promise.all([
    getPage(translation, locale),
    listPageVersions(
      { ...translation, token: searchParamsResult.token },
      locale
    ),
    getLatestPageVersion(translation, locale),
    getTenantDisplayTimeZone(tenantId),
    canAskReadersToAgree(tenantId, pageId, locale),
    getMessages(),
  ]);

  if (!pageResult.ok) {
    if (pageResult.notFound) {
      notFound();
    }

    await redirectToLoginIfSessionRejected(pageResult);

    return <PageLoadError message={pageResult.message} />;
  }

  if (!versionsResult.ok) {
    await redirectToLoginIfSessionRejected(versionsResult);

    return <PageLoadError message={versionsResult.message} />;
  }

  // Without the newest body the editor would start empty, and saving would
  // write that over the page.
  if (!latestResult.ok) {
    await redirectToLoginIfSessionRejected(latestResult);

    return <PageLoadError message={latestResult.message} />;
  }

  const selectedLocale = pageResult.page.locale;

  const versionsPageHref = (token: string) =>
    token ? pageVersionsPageHref(selectedLocale, token) : undefined;

  return (
    <ConsoleSection.Stack>
      {selectedLocale ? (
        <TranslationTabs
          hrefFor={hrefFor}
          locales={locales}
          selectedLocale={selectedLocale}
          translatedLocales={visibleLocales}
        >
          {translatedLocales.length > 1 ? (
            <PageTranslationDeleteButton
              action={deletePageTranslationAction}
              pageId={pageId}
              tenantId={tenantId}
              translationLocale={selectedLocale}
            />
          ) : null}
        </TranslationTabs>
      ) : null}
      {/* A key per translation, so the editor's unsaved body never carries over to another language. */}
      <PageWorkspace
        asksReadersToAgree={asksReadersToAgree}
        initialPage={pageResult.page}
        key={selectedLocale}
        latestVersion={latestResult.version}
        locale={locale}
        nextHref={versionsPageHref(versionsResult.nextToken)}
        pageSize={DEFAULT_PAGE_SIZE}
        previousHref={versionsPageHref(versionsResult.previousToken)}
        publishAction={publishVersionAction}
        readVersionAction={readPageVersionAction}
        rollbackAction={rollbackVersionAction}
        saveAction={savePageAction}
        tenantId={tenantId}
        timeZone={timeZone}
        unpublishAction={unpublishPageAction}
        versions={versionsResult.versions}
        versionsPaginationLabel={t(
          "admin.pages.workspace.versions_pagination_aria"
        )}
      />
    </ConsoleSection.Stack>
  );
};

/**
 * Deleting the page, for a Tenant admin alone, since the API refuses anyone
 * else, and only while no translation of it is published, since the API
 * refuses that too. A page that could not be read is already reported by the
 * workspace above.
 */
const PageDeleteSection = async ({
  params,
}: Pick<EditPagePageProps, "params">) => {
  const [rawParams, tenantId, locale] = await Promise.all([
    params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(editPageParamsSchema, rawParams);

  if (!parsedParams) {
    return null;
  }

  const { page_id: pageId } = parsedParams;

  const [pageResult, translationsResult] = await Promise.all([
    getPage({ pageId, tenantId }, locale),
    listPageTranslations({ pageId, tenantId }, locale),
  ]);

  if (
    !(pageResult.ok && translationsResult.ok) ||
    translationsResult.translations.some(
      (translation) => translation.publishedVersionId
    )
  ) {
    return null;
  }

  const { slug, title } = pageResult.page;

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Message message="admin.pages.delete.title" />
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Message message="admin.pages.delete.description" />
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
        <ConsoleSection.Actions>
          <PageDeleteDialog
            action={deletePageAction}
            // A rename remounts the dialog with the title it now names.
            key={`${pageId}:delete:${title}`}
            pageId={pageId}
            slug={slug}
            tenantId={tenantId}
            title={title}
          />
        </ConsoleSection.Actions>
      </ConsoleSection.Header>
    </ConsoleSection.Root>
  );
};

const EditPageTitle = async () =>
  (await canWriteCatalogue()) ? (
    <Message message="admin.pages.edit_title" />
  ) : (
    <Message message="admin.pages.view_title" />
  );

const EditPageDescription = async () =>
  (await canWriteCatalogue()) ? (
    <Message message="admin.pages.edit_description" />
  ) : (
    <Message message="admin.pages.view_description" />
  );

const EditPagePage = ({ params, searchParams }: EditPagePageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
              <EditPageTitle />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/setup/pages#writing-and-publishing">
              <Message message="admin.pages.edit_title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <EditPageDescription />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
      <ConsolePage.Actions>
        <Suspense fallback={<SkeletonButton className="w-32" />}>
          <LinkButton render={<Link href="/pages" />} variant="outline">
            <Message message="admin.pages.back_to_list" />
          </LinkButton>
        </Suspense>
      </ConsolePage.Actions>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <FlashToast>
        <ClientMessage message="admin.pages.created" />
      </FlashToast>
      <FlashToast keyName="created_content_unsaved" type="destructive">
        <ClientMessage message="admin.pages.created_content_unsaved" />
      </FlashToast>
      <FlashToast keyName="saved">
        <ClientMessage message="admin.pages.saved" />
      </FlashToast>
      <FlashToast keyName="published">
        <ClientMessage message="admin.pages.published_success" />
      </FlashToast>
      <FlashToast keyName="unpublished">
        <ClientMessage message="admin.pages.unpublished" />
      </FlashToast>
      <FlashToast keyName="rolled_back">
        <ClientMessage message="admin.pages.rolled_back" />
      </FlashToast>
      <FlashToast keyName="translation_added">
        <ClientMessage message="admin.pages.translations.added" />
      </FlashToast>
      <FlashToast keyName="translation_deleted">
        <ClientMessage message="admin.pages.translations.deleted" />
      </FlashToast>

      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.pages.detail_error" />
          </Suspense>
        }
      >
        <Suspense fallback={<PageWorkspaceSkeleton />}>
          <TenantEditorFieldset>
            <PageWorkspaceData params={params} searchParams={searchParams} />
          </TenantEditorFieldset>
        </Suspense>
      </SectionErrorBoundary>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="admin.pages.delete.section_error" />
          </Suspense>
        }
      >
        <Suspense fallback={null}>
          <TenantAdminOnly>
            <PageDeleteSection params={params} />
          </TenantAdminOnly>
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default EditPagePage;
