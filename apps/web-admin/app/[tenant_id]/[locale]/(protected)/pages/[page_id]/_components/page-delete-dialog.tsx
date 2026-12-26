"use client";

import * as ActionForm from "@publira/ui-components/action-form";

import { ClientMessage } from "#components/client-message";
import * as DeleteDialog from "#components/delete-dialog";

import { formatPagePath, isPageSlugConfirmed } from "../../page-types";
import type { PageDeleteActionState } from "../../page-types";

interface PageDeleteDialogProps {
  action: (
    prevState: PageDeleteActionState,
    formData: FormData
  ) => Promise<PageDeleteActionState>;
  pageId: string;
  /** The page's slug, which the typed confirmation has to equal. */
  slug: string;
  tenantId: string;
  /** The title of the page's default translation, which the dialog names it by. */
  title: string;
}

/**
 * Deletes the page from a dialog that asks for its slug. A refusal stays in
 * the dialog with the reason and, where there is one, a link to what clears
 * it; a deletion leaves for the page list, which the Action redirects to.
 */
export const PageDeleteDialog = ({
  action,
  pageId,
  slug,
  tenantId,
  title,
}: PageDeleteDialogProps) => (
  <DeleteDialog.Root isConfirmed={(typed) => isPageSlugConfirmed(typed, slug)}>
    <DeleteDialog.Trigger>
      <ClientMessage message="admin.pages.delete.action" />
    </DeleteDialog.Trigger>
    <DeleteDialog.Form action={action}>
      {({ state }) => (
        <>
          <input name="tenant_id" type="hidden" value={tenantId} />
          <input name="page_id" type="hidden" value={pageId} />

          <DeleteDialog.Header>
            <DeleteDialog.Title>
              <ClientMessage
                message="admin.pages.delete.confirm_title"
                values={{ title }}
              />
            </DeleteDialog.Title>
            <DeleteDialog.Description>
              <span>
                <ClientMessage message="admin.pages.delete.confirm_description" />
              </span>
              <span>
                <ClientMessage message="admin.pages.delete.confirm_kept" />
              </span>
            </DeleteDialog.Description>
          </DeleteDialog.Header>

          <DeleteDialog.Confirmation name="slug_confirmation">
            <ClientMessage
              message="admin.pages.delete.slug_label"
              values={{ slug: formatPagePath(slug) }}
            />
          </DeleteDialog.Confirmation>

          <DeleteDialog.Refusal>
            {state?.link ? (
              <DeleteDialog.ReferenceLink href={state.link.href}>
                {state.link.reference === "unpublish" ? (
                  <ClientMessage message="admin.pages.delete.open_published" />
                ) : (
                  <ClientMessage message="admin.pages.delete.open_legal_pages" />
                )}
              </DeleteDialog.ReferenceLink>
            ) : null}
          </DeleteDialog.Refusal>

          <DeleteDialog.Footer>
            <DeleteDialog.Submit>
              <ActionForm.Idle>
                <ClientMessage message="admin.pages.delete.confirm_action" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <ClientMessage message="admin.pages.delete.pending" />
              </ActionForm.Pending>
            </DeleteDialog.Submit>
          </DeleteDialog.Footer>
        </>
      )}
    </DeleteDialog.Form>
  </DeleteDialog.Root>
);
