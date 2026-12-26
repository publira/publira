"use client";

import * as ActionForm from "@publira/ui-components/action-form";

import { ClientMessage } from "#components/client-message";
import * as DeleteDialog from "#components/delete-dialog";

import type { CreatorDeleteActionState } from "../../creator-types";
import { CREATOR_CREDITS_TITLE_ID } from "../_lib/creator-credits-anchor";

interface CreatorDeleteDialogProps {
  action: (
    prevState: CreatorDeleteActionState,
    formData: FormData
  ) => Promise<CreatorDeleteActionState>;
  creatorId: string;
  creatorPublicId: string;
  /** The Author's saved name, which the typed confirmation has to equal. */
  name: string;
  tenantId: string;
}

/**
 * Deletes the Author from a dialog that asks for their name. A refusal stays
 * in the dialog, naming what refers to them, and a refusal for a credit links
 * to the Credits section above; a deletion leaves for the Author list, which
 * the Action redirects to.
 */
export const CreatorDeleteDialog = ({
  action,
  creatorId,
  creatorPublicId,
  name,
  tenantId,
}: CreatorDeleteDialogProps) => (
  <DeleteDialog.Root isConfirmed={(typed) => typed === name}>
    <DeleteDialog.Trigger>
      <ClientMessage message="admin.creators.delete.action" />
    </DeleteDialog.Trigger>
    <DeleteDialog.Form action={action}>
      {({ state }) => (
        <>
          <input name="tenant_id" type="hidden" value={tenantId} />
          <input name="creator_id" type="hidden" value={creatorId} />
          <input
            name="creator_public_id"
            type="hidden"
            value={creatorPublicId}
          />

          <DeleteDialog.Header>
            <DeleteDialog.Title>
              <ClientMessage
                message="admin.creators.delete.confirm_title"
                values={{ name }}
              />
            </DeleteDialog.Title>
            <DeleteDialog.Description>
              <span>
                <ClientMessage message="admin.creators.delete.confirm_description" />
              </span>
              <span>
                <ClientMessage message="admin.creators.delete.confirm_kept" />
              </span>
            </DeleteDialog.Description>
          </DeleteDialog.Header>

          <DeleteDialog.Confirmation name="name_confirmation">
            <ClientMessage message="admin.creators.delete.name_label" />
          </DeleteDialog.Confirmation>

          <DeleteDialog.Refusal>
            {state?.reference === "credits" ? (
              <DeleteDialog.SectionLink sectionId={CREATOR_CREDITS_TITLE_ID}>
                <ClientMessage message="admin.creators.delete.view_credits" />
              </DeleteDialog.SectionLink>
            ) : null}
          </DeleteDialog.Refusal>

          <DeleteDialog.Footer>
            <DeleteDialog.Submit>
              <ActionForm.Idle>
                <ClientMessage message="admin.creators.delete.confirm_action" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <ClientMessage message="admin.creators.delete.pending" />
              </ActionForm.Pending>
            </DeleteDialog.Submit>
          </DeleteDialog.Footer>
        </>
      )}
    </DeleteDialog.Form>
  </DeleteDialog.Root>
);
