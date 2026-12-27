"use client";

import * as ActionForm from "@publira/ui-components/action-form";

import { useClientMessages } from "#components/client-message";
import * as ConfirmButton from "#components/confirm-button";
import { useTenantId } from "#lib/use-tenant-id";

interface EpisodeImageDeleteButtonProps {
  action: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  episodeId: string;
  imageId: string;
  /** The page's 1-based place in the episode, as the grid shows it. */
  position: number;
}

/**
 * Deletes one page once staff confirm it. The page leaves the grid with the
 * button in it, so success is a toast.
 */
export const EpisodeImageDeleteButton = ({
  action,
  episodeId,
  imageId,
  position,
}: EpisodeImageDeleteButtonProps) => {
  const t = useClientMessages();
  const tenantId = useTenantId();

  return (
    <ConfirmButton.Root action={action}>
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="episode_id" type="hidden" value={episodeId} />
      <input name="image_id" type="hidden" value={imageId} />
      <ConfirmButton.Trigger
        aria-label={t("admin.series.episodes.image_delete.label", {
          position,
        })}
        size="sm"
      >
        <ActionForm.Idle>
          {t("admin.series.episodes.image_delete.action")}
        </ActionForm.Idle>
        <ActionForm.Pending>
          {t("admin.series.episodes.image_delete.pending")}
        </ActionForm.Pending>
      </ConfirmButton.Trigger>
      <ConfirmButton.Content>
        <ConfirmButton.Header>
          <ConfirmButton.Title>
            {t("admin.series.episodes.image_delete.confirm_title", {
              position,
            })}
          </ConfirmButton.Title>
          <ConfirmButton.Description>
            {t("admin.series.episodes.image_delete.confirm_description")}
          </ConfirmButton.Description>
        </ConfirmButton.Header>
        <ConfirmButton.Footer>
          <ConfirmButton.Action>
            {t("admin.series.episodes.image_delete.confirm_action")}
          </ConfirmButton.Action>
        </ConfirmButton.Footer>
      </ConfirmButton.Content>
    </ConfirmButton.Root>
  );
};
