import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import {
  isSignedInTenantEditor,
  redirectToLoginIfSessionRejected,
} from "#lib/auth-session";
import { listEpisodeImages } from "#lib/episode";

import type {
  EditEpisodeContext,
  EditEpisodeSectionProps,
} from "../_lib/edit-episode-context";
import {
  loadEpisode,
  readPublishedEpisodeHeld,
  resolveEditEpisodeContext,
} from "../_lib/edit-episode-context";
import {
  deleteEpisodeImageAction,
  reorderEpisodeImagesAction,
} from "../_lib/image-actions";
import { EpisodeImagesSortableGrid } from "./episode-images-sortable-grid";
import { EpisodeSectionError } from "./episode-section-error";

/**
 * Whether the member may reorder, replace, and delete the pages: an Editor or
 * a Tenant admin, unless {@link readPublishedEpisodeHeld} holds them off.
 */
const canEditEpisodePages = async (
  context: EditEpisodeContext
): Promise<boolean> => {
  const [editor, held] = await Promise.all([
    isSignedInTenantEditor(context.tenantId),
    readPublishedEpisodeHeld(context),
  ]);

  return editor && !held;
};

/** How to reorder, replace, and delete the pages, to a member who may. */
export const EpisodeImageListDescription = async ({
  params,
}: EditEpisodeSectionProps) => {
  const canEdit = await canEditEpisodePages(
    await resolveEditEpisodeContext(params)
  );

  if (!canEdit) {
    return null;
  }

  return (
    <ConsoleSection.Description>
      <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
        <Message message="admin.series.episodes.image_list_description" />
      </Suspense>
    </ConsoleSection.Description>
  );
};

export const EpisodeImageList = async ({ params }: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);
  const episodeResult = await loadEpisode(context);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.image_list_error" />}
      />
    );
  }

  const [imagesResult, canEdit] = await Promise.all([
    listEpisodeImages(
      { episodeId: episodeResult.episode.id, tenantId: context.tenantId },
      context.locale
    ),
    canEditEpisodePages(context),
  ]);

  await redirectToLoginIfSessionRejected(imagesResult);

  // A failed read hands back an empty `images`, so the "nothing uploaded yet"
  // state has to stay behind `imagesResult.ok`; otherwise the section says the
  // images are missing and that they were never uploaded, in the same breath.
  if (!imagesResult.ok) {
    return (
      <EpisodeSectionError
        message={imagesResult.message}
        title={<Message message="admin.series.episodes.image_list_error" />}
      />
    );
  }

  if (imagesResult.images.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
          <Message message="admin.series.episodes.image_list_empty" />
        </Suspense>
      </p>
    );
  }

  return (
    <EpisodeImagesSortableGrid
      canEdit={canEdit}
      deleteAction={deleteEpisodeImageAction}
      episodeId={episodeResult.episode.id}
      images={imagesResult.images}
      reorderAction={reorderEpisodeImagesAction}
    />
  );
};
