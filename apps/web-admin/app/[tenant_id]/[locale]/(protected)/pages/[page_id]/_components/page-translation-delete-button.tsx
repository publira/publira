import { getLocaleLabel } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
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
  const language = getLocaleLabel(translationLocale);

  return (
    <ConfirmButton.Root action={action}>
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="page_id" type="hidden" value={pageId} />
      <input
        name="translation_locale"
        type="hidden"
        value={translationLocale}
      />
      <Suspense fallback={<SkeletonButton className="w-34" size="sm" />}>
        <ConfirmButton.Trigger size="sm">
          <ActionForm.Idle>
            <Message message="admin.pages.translations.delete_action" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="admin.pages.translations.deleting" />
          </ActionForm.Pending>
        </ConfirmButton.Trigger>
      </Suspense>
      <ConfirmButton.Content>
        <ConfirmButton.Header>
          <ConfirmButton.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message
                message="admin.pages.translations.delete_confirm_title"
                values={{ language }}
              />
            </Suspense>
          </ConfirmButton.Title>
          <ConfirmButton.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message
                message="admin.pages.translations.delete_confirm_description"
                values={{ language }}
              />
            </Suspense>
          </ConfirmButton.Description>
        </ConfirmButton.Header>
        <ConfirmButton.Footer>
          <Suspense fallback={<SkeletonButton className="w-20" />}>
            <ConfirmButton.Action>
              <Message message="admin.pages.translations.delete_confirm_action" />
            </ConfirmButton.Action>
          </Suspense>
        </ConfirmButton.Footer>
      </ConfirmButton.Content>
    </ConfirmButton.Root>
  );
};
