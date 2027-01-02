"use client";

import type { DragEndEvent } from "@dnd-kit/react";
import { isPuzzleUrl } from "@publira/comic-viewer-shell";
import { PageThumbnail } from "@publira/comic-viewer-shell/page-thumbnail";
import type * as ActionForm from "@publira/ui-components/action-form";
import { FormMessageRegion } from "@publira/ui-components/form-message";
import * as Toast from "@publira/ui-components/toast";
import Image from "next/image";
import { useCallback, useOptimistic, useState, useTransition } from "react";

import { ClientMessage, useClientMessages } from "#components/client-message";
import * as Sortable from "#components/sortable-list";
import type { EpisodeImageItem } from "#lib/episode";
import { useTenantId } from "#lib/use-tenant-id";

import type { EpisodeImageReorderResult } from "../episode-edit-types";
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
  episodeId: string;
  images: EpisodeImageItem[];
  reorderAction: (formData: FormData) => Promise<EpisodeImageReorderResult>;
}

const imageId = (image: EpisodeImageItem): string => image.id;

const EpisodePageImage = ({
  image,
  label,
}: {
  image: EpisodeImageItem;
  label: string;
}) =>
  isPuzzleUrl(image.imageUrl) ? (
    <div className="h-36 w-full overflow-hidden rounded-control [--viewer-mat:var(--color-background)]">
      <PageThumbnail aria-label={label} image={image} />
    </div>
  ) : (
    <Image
      alt={label}
      className="h-36 w-full rounded-control object-cover"
      height={Math.max(image.height, 144)}
      // The cell is one grid column wide, not the manuscript page's own
      // width, so the loader is asked for the column instead of the original.
      sizes="(max-width: 768px) 50vw, 33vw"
      src={image.imageUrl}
      width={Math.max(image.width, 240)}
    />
  );

export const EpisodeImagesSortableGrid = ({
  canEdit,
  deleteAction,
  episodeId,
  images,
  reorderAction,
}: EpisodeImagesSortableGridProps) => {
  const t = useClientMessages();
  const tenantId = useTenantId();
  const { add } = Toast.useManager();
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
        formData.set("episode_id", episodeId);
        formData.set(
          "ordered_image_ids",
          JSON.stringify(nextItems.map(imageId))
        );

        const result = await reorderAction(formData);
        setReorderErrorMessage(result.ok ? "" : result.message);

        if (result.ok && result.reviewReopened) {
          add({
            title: (
              <ClientMessage message="admin.series.episodes.review.reopened" />
            ),
            type: "success",
          });
        }
      });
    },
    [
      add,
      episodeId,
      optimisticItems,
      reorderAction,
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
              <EpisodePageImage
                image={image}
                label={t("admin.series.episodes.image_alt", {
                  index: index + 1,
                })}
              />
              <figcaption className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {image.displayOrder} / {image.width}x{image.height}
                </span>
                {canEdit ? (
                  <Sortable.ItemHandle>
                    <ClientMessage
                      message="admin.series.episodes.image_reorder_action"
                      values={{ position: index + 1 }}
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
