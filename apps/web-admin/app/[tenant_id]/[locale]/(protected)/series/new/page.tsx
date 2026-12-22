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
import {
  isSignedInTenantEditor,
  isSignedInTenantEditorButNotAdmin,
} from "#lib/auth-session";
import { listAllCreators } from "#lib/creator";
import { listCreatorRoles } from "#lib/creator-roles";
import { listGenres } from "#lib/genre";
import { getMessages } from "#lib/get-messages";
import { listAllLabels } from "#lib/label";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { listTagSuggestions } from "#lib/tag";
import { getTenantCommentSettings } from "#lib/tenant-comment-settings";
import { getTenantId } from "#lib/tenant-id";
import { getTenantPurchaseSettings } from "#lib/tenant-purchase-settings";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import { SeriesForm } from "../_components/series-form";
import { createSeriesAction } from "../_lib/actions";

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isEditor] = await Promise.all([
    getMessages(),
    isSignedInTenantEditor(tenantId),
  ]);

  return {
    title: isEditor ? t("admin.series.new_title") : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const NewSeriesFormSkeleton = () => (
  <div className="grid gap-4">
    <Skeleton className="h-20" />
    <Skeleton className="h-24" />
    <Skeleton className="h-32" />
    <Skeleton className="ml-auto h-10 w-36" />
  </div>
);

const NewSeriesFormData = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [
    creatorsResult,
    creatorRolesResult,
    labelsResult,
    genresResult,
    tagsResult,
    commentSettingsResult,
    purchaseSettingsResult,
    timeZone,
    t,
    creditSharesLocked,
  ] = await Promise.all([
    // Walk every cursor page so the Combobox can search past the first 100.
    listAllCreators(),
    // In the tenant's priority order, which is the order the credit list on
    // the form is shown in.
    listCreatorRoles(),
    listAllLabels(),
    listGenres(),
    listTagSuggestions(tenantId, locale),
    // Only to name the tenant's own mode inside the option that follows it, so
    // a read that failed leaves that option unnamed rather than the form
    // unusable.
    getTenantCommentSettings(tenantId, locale),
    // Likewise for the tenant's default place of sale.
    getTenantPurchaseSettings(tenantId, locale),
    readTenantTimeZone(tenantId),
    // The placeholders are attributes, which cannot stream in as nodes.
    getMessagesFor(locale),
    isSignedInTenantEditorButNotAdmin(tenantId),
  ]);

  return (
    <SeriesForm
      action={createSeriesAction}
      creditSharesLocked={creditSharesLocked}
      creatorRoles={creatorRolesResult.creatorRoles}
      creatorRolesErrorMessage={
        creatorRolesResult.ok ? undefined : creatorRolesResult.message
      }
      creators={creatorsResult.creators}
      creatorsErrorMessage={
        creatorsResult.ok ? undefined : creatorsResult.message
      }
      genres={genresResult.genres}
      genresErrorMessage={genresResult.ok ? undefined : genresResult.message}
      labels={labelsResult.labels}
      labelsErrorMessage={labelsResult.ok ? undefined : labelsResult.message}
      mode="create"
      synopsisPlaceholder={t("admin.series.form.synopsis_placeholder")}
      tagSuggestions={tagsResult.tagNames}
      tagSuggestionsErrorMessage={
        tagsResult.ok ? undefined : tagsResult.message
      }
      tenantCommentMode={
        commentSettingsResult.ok ? commentSettingsResult.commentMode : undefined
      }
      tenantPurchaseAvailability={
        purchaseSettingsResult.ok
          ? purchaseSettingsResult.settings.purchaseAvailability
          : undefined
      }
      tenantId={tenantId}
      timeZone={timeZone}
      titlePlaceholder={t("admin.series.form.title_placeholder")}
    />
  );
};

const NewSeriesPage = () => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantEditorRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
                  <Message message="admin.series.new_title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/catalog/series#creating-a-series">
                  <Message message="admin.series.new_title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
          </ConsolePage.Heading>
          <ConsolePage.Actions>
            <Suspense fallback={<SkeletonButton className="w-32" />}>
              <LinkButton render={<Link href="/series" />} variant="outline">
                <Message message="admin.series.back_to_list" />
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
            <Suspense fallback={<NewSeriesFormSkeleton />}>
              <NewSeriesFormData />
            </Suspense>
          </SectionErrorBoundary>
        </ConsolePage.Content>
      </TenantEditorRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default NewSeriesPage;
