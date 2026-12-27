import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

import type { PageFormState, PageVersionListItem } from "../page-types";

interface PagePublishFormProps {
  /**
   * Whether publishing can ask readers to agree to the version again: the page
   * is the tenant's terms of service or privacy policy, and the member of staff
   * is a tenant admin, the one role the API lets ask.
   */
  asksReadersToAgree: boolean;
  disabled: boolean;
  pageId: string;
  publishAction: (
    prevState: PageFormState,
    formData: FormData
  ) => Promise<PageFormState>;
  tenantId: string;
  translationLocale: string;
  version: PageVersionListItem;
}

/**
 * A version row's **Publish**. On a page readers agree to, it asks first
 * whether this version is one they have to agree to again or a correction that
 * leaves their agreement standing, since the same button serves both and only
 * the publisher knows which the edit was. A refusal is shown under the button
 * and leaves the row in place.
 */
export const PagePublishForm = ({
  asksReadersToAgree,
  disabled,
  pageId,
  publishAction,
  tenantId,
  translationLocale,
  version,
}: PagePublishFormProps) => {
  const formId = `publish-page-version-${version.id}`;

  const label = (
    <Suspense fallback={<SkeletonLine className="h-4 w-14" />}>
      <Message message="admin.pages.workspace.publish" />
    </Suspense>
  );

  return (
    <ActionForm.Root action={publishAction} className="grid gap-2" id={formId}>
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="page_id" type="hidden" value={pageId} />
      <input
        name="translation_locale"
        type="hidden"
        value={translationLocale}
      />
      <input name="version_id" type="hidden" value={version.id} />
      {asksReadersToAgree ? (
        <ActionForm.Fieldset className="contents">
          <ConfirmDialog.Root>
            <ConfirmDialog.Trigger
              disabled={disabled}
              render={
                <Button
                  className="justify-self-start"
                  type="button"
                  variant="outline"
                />
              }
            >
              {label}
            </ConfirmDialog.Trigger>
            <ConfirmDialog.Content>
              <ConfirmDialog.Header>
                <ConfirmDialog.Title>
                  <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                    <Message
                      message="admin.pages.workspace.publish_agreement.title"
                      values={{ version: `v${version.versionNumber}` }}
                    />
                  </Suspense>
                </ConfirmDialog.Title>
                <ConfirmDialog.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                    <Message message="admin.pages.workspace.publish_agreement.description" />
                  </Suspense>
                </ConfirmDialog.Description>
              </ConfirmDialog.Header>
              {/* Three buttons do not fit the dialog's width in a row, so they stack, the choice that asks on top. */}
              <ConfirmDialog.Footer className="sm:flex-col-reverse">
                <Suspense fallback={<SkeletonButton className="w-20" />}>
                  <ConfirmDialog.Cancel>
                    <Message message="admin.common.cancel" />
                  </ConfirmDialog.Cancel>
                </Suspense>
                <Suspense fallback={<SkeletonButton className="w-36" />}>
                  <ConfirmDialog.Action
                    form={formId}
                    name="require_agreement"
                    value="0"
                    variant="outline"
                  >
                    <Message message="admin.pages.workspace.publish_agreement.correction" />
                  </ConfirmDialog.Action>
                </Suspense>
                <Suspense fallback={<SkeletonButton className="w-48" />}>
                  <ConfirmDialog.Action
                    form={formId}
                    name="require_agreement"
                    value="1"
                    variant="default"
                  >
                    <Message message="admin.pages.workspace.publish_agreement.require" />
                  </ConfirmDialog.Action>
                </Suspense>
              </ConfirmDialog.Footer>
            </ConfirmDialog.Content>
          </ConfirmDialog.Root>
        </ActionForm.Fieldset>
      ) : (
        <ActionForm.Submit
          className="justify-self-start"
          disabled={disabled}
          variant="outline"
        >
          {label}
        </ActionForm.Submit>
      )}
    </ActionForm.Root>
  );
};
