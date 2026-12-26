"use client";

import * as ActionForm from "@publira/ui-components/action-form";

import { ClientMessage } from "#components/client-message";
import * as DeleteDialog from "#components/delete-dialog";
import type { LabelDeletionReference } from "#lib/label";

import type { LabelDeleteActionState } from "../../label-types";

interface LabelDeleteDialogProps {
  action: (
    prevState: LabelDeleteActionState,
    formData: FormData
  ) => Promise<LabelDeleteActionState>;
  labelId: string;
  labelPublicId: string;
  /** The label's saved name, which the typed confirmation has to equal. */
  name: string;
  tenantId: string;
}

const REFERENCE_HREFS: Record<
  LabelDeletionReference,
  (labelId: string) => string
> = {
  promotion_codes: () => "/promotion-codes",
  series: (labelId) =>
    `/series?${new URLSearchParams({ label_id: labelId }).toString()}`,
  subscription_plans: () => "/subscription-plans",
};

/** The screen a refusal points to, where what refers to the label is. */
const ReferenceLink = ({
  labelId,
  reference,
}: {
  labelId: string;
  reference: LabelDeletionReference;
}) => (
  <DeleteDialog.ReferenceLink href={REFERENCE_HREFS[reference](labelId)}>
    {reference === "promotion_codes" ? (
      <ClientMessage message="admin.labels.delete.view_promotion_codes" />
    ) : null}
    {reference === "series" ? (
      <ClientMessage message="admin.labels.delete.view_series" />
    ) : null}
    {reference === "subscription_plans" ? (
      <ClientMessage message="admin.labels.delete.view_subscription_plans" />
    ) : null}
  </DeleteDialog.ReferenceLink>
);

/**
 * Deletes the label from a dialog that asks for its name. A refusal stays in
 * the dialog, naming what refers to the label; a deletion leaves for the label
 * list, which the Action redirects to.
 */
export const LabelDeleteDialog = ({
  action,
  labelId,
  labelPublicId,
  name,
  tenantId,
}: LabelDeleteDialogProps) => (
  <DeleteDialog.Root isConfirmed={(typed) => typed === name}>
    <DeleteDialog.Trigger>
      <ClientMessage message="admin.labels.delete.action" />
    </DeleteDialog.Trigger>
    <DeleteDialog.Form action={action}>
      {({ state }) => (
        <>
          <input name="tenant_id" type="hidden" value={tenantId} />
          <input name="label_id" type="hidden" value={labelId} />
          <input name="label_public_id" type="hidden" value={labelPublicId} />

          <DeleteDialog.Header>
            <DeleteDialog.Title>
              <ClientMessage
                message="admin.labels.delete.confirm_title"
                values={{ name }}
              />
            </DeleteDialog.Title>
            <DeleteDialog.Description>
              <span>
                <ClientMessage message="admin.labels.delete.confirm_description" />
              </span>
              <span>
                <ClientMessage message="admin.labels.delete.confirm_kept" />
              </span>
            </DeleteDialog.Description>
          </DeleteDialog.Header>

          <DeleteDialog.Confirmation name="name_confirmation">
            <ClientMessage message="admin.labels.delete.name_label" />
          </DeleteDialog.Confirmation>

          <DeleteDialog.Refusal>
            {state?.reference ? (
              <ReferenceLink labelId={labelId} reference={state.reference} />
            ) : null}
          </DeleteDialog.Refusal>

          <DeleteDialog.Footer>
            <DeleteDialog.Submit>
              <ActionForm.Idle>
                <ClientMessage message="admin.labels.delete.confirm_action" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <ClientMessage message="admin.labels.delete.pending" />
              </ActionForm.Pending>
            </DeleteDialog.Submit>
          </DeleteDialog.Footer>
        </>
      )}
    </DeleteDialog.Form>
  </DeleteDialog.Root>
);
