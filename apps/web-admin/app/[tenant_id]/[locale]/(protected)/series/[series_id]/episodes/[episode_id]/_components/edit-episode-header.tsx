import { LinkButton } from "@publira/ui-components/button";
import * as SectionErrorCatch from "@publira/ui-components/section-error-fallback";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { encodePath } from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import { Message } from "#components/message";
import {
  canWriteCatalogue,
  TenantEditorOnly,
} from "#components/tenant-role-gate";

import type {
  EditEpisodeSectionProps,
  EditEpisodeTabProps,
} from "../_lib/edit-episode-context";
import {
  resolveActiveTab,
  resolveEditEpisodeContext,
} from "../_lib/edit-episode-context";
import { EpisodeContext } from "./episode-context";

export const EditEpisodeTitle = async ({
  searchParams,
}: EditEpisodeTabProps) => {
  const [activeTab, canWrite] = await Promise.all([
    resolveActiveTab(searchParams),
    canWriteCatalogue(),
  ]);

  if (activeTab === "eye-catch") {
    return canWrite ? (
      <Message message="admin.series.episodes.eye_catch_title" />
    ) : (
      <Message message="admin.series.episodes.eye_catch_view_title" />
    );
  }

  return canWrite ? (
    <Message message="admin.series.episodes.edit_title" />
  ) : (
    <Message message="admin.series.episodes.view_title" />
  );
};

export const EditEpisodeDescription = async ({
  searchParams,
}: EditEpisodeTabProps) => {
  const [activeTab, canWrite] = await Promise.all([
    resolveActiveTab(searchParams),
    canWriteCatalogue(),
  ]);

  if (activeTab === "eye-catch") {
    return canWrite ? (
      <Message message="admin.series.episodes.eye_catch_description" />
    ) : (
      <Message message="admin.series.episodes.eye_catch_view_description" />
    );
  }

  return canWrite ? (
    <Message message="admin.series.episodes.edit_description" />
  ) : (
    <Message message="admin.series.episodes.view_description" />
  );
};

export const EditEpisodeContextLine = async ({
  params,
}: EditEpisodeSectionProps) => {
  const { episodeId, seriesId } = await resolveEditEpisodeContext(params);

  return (
    <SectionErrorCatch.Root
      fallback={
        <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
          <Message
            message="admin.series.episodes.context"
            values={{ episode: episodeId, series: seriesId }}
          />
        </Suspense>
      }
    >
      <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
        <EpisodeContext episodePublicId={episodeId} seriesPublicId={seriesId} />
      </Suspense>
    </SectionErrorCatch.Root>
  );
};

export const EditEpisodeActions = async ({
  params,
}: EditEpisodeSectionProps) => {
  const { seriesId } = await resolveEditEpisodeContext(params);

  return (
    <div className="flex gap-2">
      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <LinkButton
          render={<Link href={encodePath("series", seriesId, "episodes")} />}
          variant="outline"
        >
          <Message message="admin.series.episodes.back_to_list" />
        </LinkButton>
      </Suspense>
      <TenantEditorOnly>
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <LinkButton
            render={
              <Link href={encodePath("series", seriesId, "episodes", "new")} />
            }
            variant="outline"
          >
            <Message message="admin.series.episodes.create_another_action" />
          </LinkButton>
        </Suspense>
      </TenantEditorOnly>
    </div>
  );
};
