"use client";

import type { DragEndEvent } from "@dnd-kit/react";
import type * as ActionForm from "@publira/ui-components/action-form";
import { FormMessageRegion } from "@publira/ui-components/form-message";
import Image from "next/image";
import { useCallback, useOptimistic, useState, useTransition } from "react";

import { ClientMessage, useClientMessages } from "#components/client-message";
import * as Sortable from "#components/sortable-list";
import type { EpisodeImageItem } from "#lib/episode";
import { useTenantId } from "#lib/use-tenant-id";

import type { EpisodeReorderResult } from "../../episode-types";
import { EpisodeImageDeleteButton } from "./episode-image-delete-button";
import { EpisodeImageReplaceDialog } from "./episode-image-replace-dialog";

interface EpisodeImagesSortableGridProps {
  /**
   * Whether the operator may change the pages. Without it the grid shows them
   * in their order with no grip to move one by, and nothing to replace or
   * delete one with.
   */
  canEdit: boolean;
  deleteAction: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  seriesPublicId: string;
  episodeId: string;
  episodePublicId: string;
  images: EpisodeImageItem[];
  reorderAction: (formData: FormData) => Promise<EpisodeReorderResult>;
}

const imageId = (image: EpisodeImageItem): string => image.id;

export const EpisodeImagesSortableGrid = ({
  canEdit,
  deleteAction,
  seriesPublicId,
  episodeId,
  episodePublicId,
  images,
  reorderAction,
}: EpisodeImagesSortableGridProps) => {
  const t = useClientMessages();
  const tenantId = useTenantId();
  const [isPending, startTransition] = useTransition();

  const [optimisticItems, setOptimisticItems] = useOptimistic(
    images,
    (_currentItems, nextItems: EpisodeImageItem[]) => nextItems
  );

  const [reorderErrorMessage, setReorderErrorMessage] = useState("");

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const currentItems = optimisticItems;
      const movedItems = Sortable.withItemMoved(currentItems, imageId, event);

      if (movedItems === currentItems) {
        return;
      }

      const nextItems = movedItems.map((item, index) => ({
        ...item,
        displayOrder: index + 1,
      }));

      startTransition(async () => {
        setOptimisticItems(nextItems);

        const formData = new FormData();
        formData.set("tenant_id", tenantId);
        formData.set("series_public_id", seriesPublicId);
        formData.set("episode_id", episodeId);
        formData.set("episode_public_id", episodePublicId);
        formData.set(
          "ordered_image_ids",
          JSON.stringify(nextItems.map(imageId))
        );

        const result = await reorderAction(formData);
        setReorderErrorMessage(result.ok ? "" : result.message);
      });
    },
    [
      episodeId,
      episodePublicId,
      optimisticItems,
      reorderAction,
      seriesPublicId,
      setOptimisticItems,
      tenantId,
    ]
  );

  return (
    <div className="grid gap-3">
      <FormMessageRegion variant="destructive">
        {reorderErrorMessage}
      </FormMessageRegion>
      <Sortable.Root
        aria-label={t("admin.series.episodes.image_list_title")}
        className="grid grid-cols-2 gap-3 md:grid-cols-3"
        onDragEnd={handleDragEnd}
      >
        {optimisticItems.map((image, index) => (
          <Sortable.Item
            className="grid gap-2 border border-border bg-background p-2"
            disabled={isPending || !canEdit}
            id={image.id}
            index={index}
            key={image.id}
            label={t("admin.series.episodes.image_alt", { index: index + 1 })}
          >
            <figure className="grid gap-2">
              <Image
                alt={t("admin.series.episodes.image_alt", {
                  index: index + 1,
                })}
                className="h-36 w-full rounded-control object-cover"
                height={Math.max(image.height, 144)}
                // The cell is one grid column wide, not the manuscript page's own
                // width, so the loader is asked for the column instead of the original.
                sizes="(max-width: 768px) 50vw, 33vw"
                src={image.imageUrl}
                width={Math.max(image.width, 240)}
              />
              <figcaption className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {image.displayOrder} / {image.width}x{image.height}
                </span>
                {canEdit ? (
                  <Sortable.ItemHandle>
                    <ClientMessage
                      message="admin.series.episodes.image_reorder_action"
                      values={{ position: String(index + 1) }}
                    />
                  </Sortable.ItemHandle>
                ) : null}
              </figcaption>
            </figure>
            {canEdit ? (
              <div className="flex flex-wrap gap-2">
                <EpisodeImageReplaceDialog
                  episodeId={episodeId}
                  imageId={image.id}
                  position={index + 1}
                />
                <EpisodeImageDeleteButton
                  action={deleteAction}
                  episodeId={episodeId}
                  imageId={image.id}
                  position={index + 1}
                />
              </div>
            ) : null}
          </Sortable.Item>
        ))}
      </Sortable.Root>
    </div>
  );
};
