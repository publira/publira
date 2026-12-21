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

import { ConsoleHelpLink } from "#components/console-help-link";
import { EyeCatchAspectImages } from "#components/eye-catch/aspect-images";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  canWriteCatalogue,
  TenantEditorFieldset,
} from "#components/tenant-role-gate";
import { parseEditTab } from "#lib/edit-tab-search-params";
import { getGenre } from "#lib/genre";
import { getMessages } from "#lib/get-messages";
import { getTenantId } from "#lib/tenant-id";
import { findTenantLocales } from "#lib/tenant-locales";

import { GenreEyeCatchForm } from "../_components/genre-eye-catch-form";
import { GenreNamesForm } from "../_components/genre-names-form";
import { GenreTabNav } from "../_components/genre-tab-nav";
import { uploadGenreEyeCatchAspectImageAction } from "../_lib/actions";

interface EditGenrePageProps {
  params: Promise<{
    genre_id: string;
    tenant_id: string;
  }>;
  searchParams: Promise<{
    tab?: string;
  }>;
}

const editGenreParamsSchema = z.object({
  genre_id: routeParamString(),
});

export const generateMetadata = async (): Promise<Metadata> => {
  const [t, canWrite] = await Promise.all([getMessages(), canWriteCatalogue()]);

  return {
    title: canWrite
      ? t("admin.genres.edit_title")
      : t("admin.genres.view_title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id", "genre_id");

const EditGenreFormSkeleton = () => (
  <div className="grid gap-4">
    <Skeleton className="h-20" />
    <Skeleton className="ml-auto h-10 w-36" />
  </div>
);

const resolveActiveTab = async (
  searchParams: EditGenrePageProps["searchParams"]
): Promise<"basic" | "eye-catch"> => parseEditTab(await searchParams);

const EditGenreTitle = async ({
  searchParams,
}: Pick<EditGenrePageProps, "searchParams">) => {
  const [activeTab, canWrite] = await Promise.all([
    resolveActiveTab(searchParams),
    canWriteCatalogue(),
  ]);

  if (activeTab === "eye-catch") {
    return canWrite ? (
      <Message message="admin.genres.eye_catch_title" />
    ) : (
      <Message message="admin.genres.eye_catch_view_title" />
    );
  }

  return canWrite ? (
    <Message message="admin.genres.edit_title" />
  ) : (
    <Message message="admin.genres.view_title" />
  );
};

const EditGenreDescription = async ({
  searchParams,
}: Pick<EditGenrePageProps, "searchParams">) => {
  const [activeTab, canWrite] = await Promise.all([
    resolveActiveTab(searchParams),
    canWriteCatalogue(),
  ]);

  if (activeTab === "eye-catch") {
    return canWrite ? (
      <Message message="admin.genres.eye_catch_description" />
    ) : (
      <Message message="admin.genres.eye_catch_view_description" />
    );
  }

  return canWrite ? (
    <Message message="admin.genres.edit_description" />
  ) : (
    <Message message="admin.genres.view_description" />
  );
};

const EditGenreTabNav = async ({
  params,
  searchParams,
}: EditGenrePageProps) => {
  const [rawParams, activeTab] = await Promise.all([
    params,
    resolveActiveTab(searchParams),
  ]);

  const parsedParams = parseRouteParams(editGenreParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  return <GenreTabNav current={activeTab} genreId={parsedParams.genre_id} />;
};

const EditGenreFormData = async ({
  params,
  searchParams,
}: EditGenrePageProps) => {
  const [rawParams, activeTab, tenantId] = await Promise.all([
    params,
    resolveActiveTab(searchParams),
    getTenantId(),
  ]);

  const parsedParams = parseRouteParams(editGenreParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const result = await getGenre({ publicId: parsedParams.genre_id });

  if (!result.ok) {
    if (result.notFound) {
      // Missing, or another tenant's genre — never told apart. Renders
      // `(protected)/not-found.tsx` inside the console chrome.
      notFound();
    }

    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Message message="admin.genres.detail_error" />
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
        <SectionError.Actions>
          <LinkButton render={<Link href="/genres" />} variant="outline">
            <Message message="admin.genres.back_to_list" />
          </LinkButton>
        </SectionError.Actions>
      </SectionError.Root>
    );
  }

  if (activeTab === "eye-catch") {
    return (
      // Both cards hold the picked file and the chosen ratio in local state,
      // so the tab is keyed by the genre it belongs to: moving to another
      // genre remounts it rather than leaving that state behind.
      <div className="grid gap-6" key={result.genre.publicId}>
        <GenreEyeCatchForm genre={result.genre} tenantId={tenantId} />
        <EyeCatchAspectImages
          id={result.genre.id}
          entity="genre"
          tenantId={tenantId}
          uploadAction={uploadGenreEyeCatchAspectImageAction}
          variants={result.genre.eyeCatchImageVariants}
        />
      </div>
    );
  }

  const [t, tenantLocales] = await Promise.all([
    getMessages(),
    findTenantLocales(tenantId),
  ]);

  return (
    <GenreNamesForm
      genre={result.genre}
      key={result.genre.publicId}
      namePlaceholder={t("admin.genres.form.name_placeholder")}
      tenantId={tenantId}
      tenantLocales={tenantLocales}
    />
  );
};

const EditGenrePage = ({ params, searchParams }: EditGenrePageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-64" />}>
              <EditGenreTitle searchParams={searchParams} />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/catalog/genres#naming-a-genre-in-each-language">
              <Message message="admin.genres.edit_title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <EditGenreDescription searchParams={searchParams} />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
      <ConsolePage.Actions>
        <Suspense fallback={<SkeletonButton className="w-32" />}>
          <LinkButton render={<Link href="/genres" />} variant="outline">
            <Message message="admin.genres.back_to_list" />
          </LinkButton>
        </Suspense>
      </ConsolePage.Actions>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <div className="grid gap-6">
        <Suspense fallback={<SkeletonLine className="h-9 w-56" />}>
          <EditGenreTabNav params={params} searchParams={searchParams} />
        </Suspense>
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.genres.detail_error" />
            </Suspense>
          }
        >
          <Suspense fallback={<EditGenreFormSkeleton />}>
            <TenantEditorFieldset>
              <EditGenreFormData params={params} searchParams={searchParams} />
            </TenantEditorFieldset>
          </Suspense>
        </SectionErrorBoundary>
      </div>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default EditGenrePage;
