"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";

import { ClientMessage } from "#components/client-message";
import * as DeleteDialog from "#components/delete-dialog";
import type { SeriesDeletionReference } from "#lib/series";

import type { SeriesDeleteActionState } from "../../series-types";

interface SeriesDeleteDialogProps {
  action: (
    prevState: SeriesDeleteActionState,
    formData: FormData
  ) => Promise<SeriesDeleteActionState>;
  seriesId: string;
  seriesPublicId: string;
  tenantId: string;
  /** The series' saved title, which the typed confirmation has to equal. */
  title: string;
}

/** The screen a refusal points to, where what refers to the series is. */
const ReferenceLink = ({
  reference,
  seriesPublicId,
}: {
  reference: SeriesDeletionReference;
  seriesPublicId: string;
}) => {
  switch (reference) {
    case "episodes": {
      return (
        <DeleteDialog.ReferenceLink
          href={encodePath("series", seriesPublicId, "episodes")}
        >
          <ClientMessage message="admin.series.delete.view_episodes" />
        </DeleteDialog.ReferenceLink>
      );
    }

    case "promotion_codes": {
      return (
        <DeleteDialog.ReferenceLink href="/promotion-codes">
          <ClientMessage message="admin.series.delete.view_promotion_codes" />
        </DeleteDialog.ReferenceLink>
      );
    }

    case "subscription_plans": {
      return (
        <DeleteDialog.ReferenceLink href="/subscription-plans">
          <ClientMessage message="admin.series.delete.view_subscription_plans" />
        </DeleteDialog.ReferenceLink>
      );
    }

    case "volumes": {
      return (
        <DeleteDialog.ReferenceLink
          href={encodePath("series", seriesPublicId, "volumes")}
        >
          <ClientMessage message="admin.series.delete.view_volumes" />
        </DeleteDialog.ReferenceLink>
      );
    }

    default: {
      return reference satisfies never;
    }
  }
};

/**
 * Deletes the series from a dialog that asks for its title. A refusal stays in
 * the dialog, naming what refers to the series; a deletion leaves for the
 * series list, which the Action redirects to.
 */
export const SeriesDeleteDialog = ({
  action,
  seriesId,
  seriesPublicId,
  tenantId,
  title,
}: SeriesDeleteDialogProps) => (
  <DeleteDialog.Root isConfirmed={(typed) => typed === title}>
    <DeleteDialog.Trigger>
      <ClientMessage message="admin.series.delete.action" />
    </DeleteDialog.Trigger>
    <DeleteDialog.Form action={action}>
      {({ state }) => (
        <>
          <input name="tenant_id" type="hidden" value={tenantId} />
          <input name="series_id" type="hidden" value={seriesId} />
          <input name="series_public_id" type="hidden" value={seriesPublicId} />

          <DeleteDialog.Header>
            <DeleteDialog.Title>
              <ClientMessage
                message="admin.series.delete.confirm_title"
                values={{ title }}
              />
            </DeleteDialog.Title>
            <DeleteDialog.Description>
              <span>
                <ClientMessage message="admin.series.delete.confirm_description" />
              </span>
              <span>
                <ClientMessage message="admin.series.delete.confirm_kept" />
              </span>
            </DeleteDialog.Description>
          </DeleteDialog.Header>

          <DeleteDialog.Confirmation name="title_confirmation">
            <ClientMessage message="admin.series.delete.title_label" />
          </DeleteDialog.Confirmation>

          <DeleteDialog.Refusal>
            {state?.reference ? (
              <ReferenceLink
                reference={state.reference}
                seriesPublicId={seriesPublicId}
              />
            ) : null}
          </DeleteDialog.Refusal>

          <DeleteDialog.Footer>
            <DeleteDialog.Submit>
              <ActionForm.Idle>
                <ClientMessage message="admin.series.delete.confirm_action" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <ClientMessage message="admin.series.delete.pending" />
              </ActionForm.Pending>
            </DeleteDialog.Submit>
          </DeleteDialog.Footer>
        </>
      )}
    </DeleteDialog.Form>
  </DeleteDialog.Root>
);
