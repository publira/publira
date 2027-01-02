import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { Message } from "#components/message";

import {
  clearHistoryAction,
  removeFromHistoryAction,
} from "../_lib/reading-history-actions";

/** `aria-label` names the episode it removes. */
export const RemoveFromHistoryButton = ({
  "aria-label": ariaLabel,
  episodeId,
  returnTo,
  tenantId,
}: {
  "aria-label": string;
  episodeId: string;
  returnTo: string;
  tenantId: string;
}) => (
  <ActionForm.Root
    action={removeFromHistoryAction}
    className="grid justify-items-end gap-2"
    showSuccess={false}
  >
    <LocaleField />
    <input name="episodeId" type="hidden" value={episodeId} />
    <input name="returnTo" type="hidden" value={returnTo} />
    <input name="tenantId" type="hidden" value={tenantId} />
    <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
      <ActionForm.Submit aria-label={ariaLabel} size="sm" variant="outline">
        <ActionForm.Idle>
          <Message message="storefront.my.history_remove" />
        </ActionForm.Idle>
        <ActionForm.Pending>
          <Message message="storefront.my.history_removing" />
        </ActionForm.Pending>
      </ActionForm.Submit>
    </Suspense>
  </ActionForm.Root>
);

/**
 * The dialog's popup is portaled out of the form, so its button names the form
 * by id. `/my` renders the control once.
 */
const CLEAR_HISTORY_FORM_ID = "clear-reading-history";

export const ClearHistoryButton = ({
  returnTo,
  tenantId,
}: {
  returnTo: string;
  tenantId: string;
}) => (
  <ActionForm.Root
    action={clearHistoryAction}
    className="grid justify-items-end gap-2"
    id={CLEAR_HISTORY_FORM_ID}
    showSuccess={false}
  >
    <LocaleField />
    <input name="returnTo" type="hidden" value={returnTo} />
    <input name="tenantId" type="hidden" value={tenantId} />
    <ActionForm.Fieldset className="contents">
      <ConfirmDialog.Root>
        <Suspense fallback={<SkeletonButton className="w-28" size="sm" />}>
          <ConfirmDialog.Trigger
            render={<Button size="sm" type="button" variant="outline" />}
          >
            <ActionForm.Idle>
              <Message message="storefront.my.history_clear" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="storefront.my.history_clearing" />
            </ActionForm.Pending>
          </ConfirmDialog.Trigger>
        </Suspense>
        <ConfirmDialog.Content>
          <ConfirmDialog.Header>
            <ConfirmDialog.Title>
              <Suspense fallback={<SkeletonLine className="h-6 w-48" />}>
                <Message message="storefront.my.history_clear_title" />
              </Suspense>
            </ConfirmDialog.Title>
            <ConfirmDialog.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
                <Message message="storefront.my.history_clear_description" />
              </Suspense>
            </ConfirmDialog.Description>
          </ConfirmDialog.Header>
          <ConfirmDialog.Footer>
            <Suspense fallback={<SkeletonButton className="w-20" />}>
              <ConfirmDialog.Cancel>
                <Message message="storefront.common.cancel" />
              </ConfirmDialog.Cancel>
            </Suspense>
            <Suspense fallback={<SkeletonButton className="w-28" />}>
              <ConfirmDialog.Action form={CLEAR_HISTORY_FORM_ID}>
                <Message message="storefront.my.history_clear" />
              </ConfirmDialog.Action>
            </Suspense>
          </ConfirmDialog.Footer>
        </ConfirmDialog.Content>
      </ConfirmDialog.Root>
    </ActionForm.Fieldset>
  </ActionForm.Root>
);
