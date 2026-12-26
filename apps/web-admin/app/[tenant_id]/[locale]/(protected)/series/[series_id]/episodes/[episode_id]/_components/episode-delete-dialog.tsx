"use client";

import * as ActionForm from "@publira/ui-components/action-form";

import { ClientMessage } from "#components/client-message";
import * as DeleteDialog from "#components/delete-dialog";
import type { EpisodeDeletionReference } from "#lib/episode";

import type { EpisodeDeleteActionState } from "../episode-edit-types";

interface EpisodeDeleteDialogProps {
  action: (
    prevState: EpisodeDeleteActionState,
    formData: FormData
  ) => Promise<EpisodeDeleteActionState>;
  episodeId: string;
  episodePublicId: string;
  seriesId: string;
  seriesPublicId: string;
  tenantId: string;
  /** The episode's saved title, which the typed confirmation has to equal. */
  title: string;
}

/**
 * The list a refusal points to, filtered to this episode. The series rides
 * along because the list's episode picker offers the episodes of a series.
 */
const ReferenceLink = ({
  episodeId,
  reference,
  seriesId,
}: {
  episodeId: string;
  reference: EpisodeDeletionReference;
  seriesId: string;
}) => {
  const query = new URLSearchParams({
    episode: episodeId,
    series: seriesId,
  }).toString();

  return reference === "purchases" ? (
    <DeleteDialog.ReferenceLink href={`/purchases?${query}`}>
      <ClientMessage message="admin.series.episodes.delete.view_purchases" />
    </DeleteDialog.ReferenceLink>
  ) : (
    <DeleteDialog.ReferenceLink href={`/access-tickets?${query}`}>
      <ClientMessage message="admin.series.episodes.delete.view_access_tickets" />
    </DeleteDialog.ReferenceLink>
  );
};

/**
 * Deletes the episode from a dialog that asks for its title. A refusal stays
 * in the dialog, naming what refers to the episode; a deletion leaves for the
 * series' episode list, which the Action redirects to.
 */
export const EpisodeDeleteDialog = ({
  action,
  episodeId,
  episodePublicId,
  seriesId,
  seriesPublicId,
  tenantId,
  title,
}: EpisodeDeleteDialogProps) => (
  <DeleteDialog.Root isConfirmed={(typed) => typed === title}>
    <DeleteDialog.Trigger>
      <ClientMessage message="admin.series.episodes.delete.action" />
    </DeleteDialog.Trigger>
    <DeleteDialog.Form action={action}>
      {({ state }) => (
        <>
          <input name="tenant_id" type="hidden" value={tenantId} />
          <input name="episode_id" type="hidden" value={episodeId} />
          <input
            name="episode_public_id"
            type="hidden"
            value={episodePublicId}
          />
          <input name="series_id" type="hidden" value={seriesId} />
          <input name="series_public_id" type="hidden" value={seriesPublicId} />

          <DeleteDialog.Header>
            <DeleteDialog.Title>
              <ClientMessage
                message="admin.series.episodes.delete.confirm_title"
                values={{ title }}
              />
            </DeleteDialog.Title>
            <DeleteDialog.Description>
              <span>
                <ClientMessage message="admin.series.episodes.delete.confirm_description" />
              </span>
              <span>
                <ClientMessage message="admin.series.episodes.delete.confirm_kept" />
              </span>
            </DeleteDialog.Description>
          </DeleteDialog.Header>

          <DeleteDialog.Confirmation name="title_confirmation">
            <ClientMessage message="admin.series.episodes.delete.title_label" />
          </DeleteDialog.Confirmation>

          <DeleteDialog.Refusal>
            {state?.reference ? (
              <ReferenceLink
                episodeId={episodeId}
                reference={state.reference}
                seriesId={seriesId}
              />
            ) : null}
          </DeleteDialog.Refusal>

          <DeleteDialog.Footer>
            <DeleteDialog.Submit>
              <ActionForm.Idle>
                <ClientMessage message="admin.series.episodes.delete.confirm_action" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <ClientMessage message="admin.series.episodes.delete.pending" />
              </ActionForm.Pending>
            </DeleteDialog.Submit>
          </DeleteDialog.Footer>
        </>
      )}
    </DeleteDialog.Form>
  </DeleteDialog.Root>
);
