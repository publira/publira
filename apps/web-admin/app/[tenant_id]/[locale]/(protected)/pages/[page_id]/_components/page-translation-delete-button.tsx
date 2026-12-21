import { getLocaleLabel } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

import type { PageFormState } from "../../page-types";

interface PageTranslationDeleteButtonProps {
  action: (
    prevState: PageFormState,
    formData: FormData
  ) => Promise<PageFormState>;
  pageId: string;
  tenantId: string;
  translationLocale: Locale;
}

/**
 * Deletes the translation on screen, with its versions, once staff confirm it.
 * Success leaves for the page's default translation, which raises the toast.
 */
export const PageTranslationDeleteButton = ({
  action,
  pageId,
  tenantId,
  translationLocale,
}: PageTranslationDeleteButtonProps) => {
  const formId = `delete-page-translation-${translationLocale}`;
  const language = getLocaleLabel(translationLocale);

  return (
    <ActionForm.Root action={action} className="grid gap-1" id={formId}>
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="page_id" type="hidden" value={pageId} />
      <input
        name="translation_locale"
        type="hidden"
        value={translationLocale}
      />
      <ConfirmDialog.Root>
        <Suspense fallback={<SkeletonButton className="w-34" size="sm" />}>
          <ConfirmDialog.Trigger
            render={<Button size="sm" type="button" variant="destructive" />}
          >
            <ActionForm.Idle>
              <Message message="admin.pages.translations.delete_action" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.pages.translations.deleting" />
            </ActionForm.Pending>
          </ConfirmDialog.Trigger>
        </Suspense>
        <ConfirmDialog.Content>
          <ConfirmDialog.Header>
            <ConfirmDialog.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                <Message
                  message="admin.pages.translations.delete_confirm_title"
                  values={{ language }}
                />
              </Suspense>
            </ConfirmDialog.Title>
            <ConfirmDialog.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                <Message
                  message="admin.pages.translations.delete_confirm_description"
                  values={{ language }}
                />
              </Suspense>
            </ConfirmDialog.Description>
          </ConfirmDialog.Header>
          <ConfirmDialog.Footer>
            <Suspense fallback={<SkeletonButton className="w-20" />}>
              <ConfirmDialog.Cancel>
                <Message message="admin.common.cancel" />
              </ConfirmDialog.Cancel>
            </Suspense>
            <Suspense fallback={<SkeletonButton className="w-20" />}>
              <ConfirmDialog.Action form={formId}>
                <Message message="admin.pages.translations.delete_confirm_action" />
              </ConfirmDialog.Action>
            </Suspense>
          </ConfirmDialog.Footer>
        </ConfirmDialog.Content>
      </ConfirmDialog.Root>
    </ActionForm.Root>
  );
};
