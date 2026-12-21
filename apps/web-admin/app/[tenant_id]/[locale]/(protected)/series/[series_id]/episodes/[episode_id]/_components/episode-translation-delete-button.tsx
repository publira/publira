import { getLocaleLabel } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

interface EpisodeTranslationDeleteButtonProps {
  action: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  episodeId: string;
  episodePublicId: string;
  seriesPublicId: string;
  tenantId: string;
  translationLocale: Locale;
}

/**
 * Deletes the title on screen once staff confirm it. Success leaves for the
 * episode's default translation, which raises the toast.
 */
export const EpisodeTranslationDeleteButton = ({
  action,
  episodeId,
  episodePublicId,
  seriesPublicId,
  tenantId,
  translationLocale,
}: EpisodeTranslationDeleteButtonProps) => {
  const formId = `delete-episode-translation-${translationLocale}`;
  const language = getLocaleLabel(translationLocale);

  return (
    <ActionForm.Root action={action} className="grid gap-1" id={formId}>
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="series_public_id" type="hidden" value={seriesPublicId} />
      <input name="episode_id" type="hidden" value={episodeId} />
      <input name="episode_public_id" type="hidden" value={episodePublicId} />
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
              <Message message="admin.series.episodes.translations.delete_action" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.series.episodes.translations.deleting" />
            </ActionForm.Pending>
          </ConfirmDialog.Trigger>
        </Suspense>
        <ConfirmDialog.Content>
          <ConfirmDialog.Header>
            <ConfirmDialog.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                <Message
                  message="admin.series.episodes.translations.delete_confirm_title"
                  values={{ language }}
                />
              </Suspense>
            </ConfirmDialog.Title>
            <ConfirmDialog.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                <Message
                  message="admin.series.episodes.translations.delete_confirm_description"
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
                <Message message="admin.series.episodes.translations.delete_confirm_action" />
              </ConfirmDialog.Action>
            </Suspense>
          </ConfirmDialog.Footer>
        </ConfirmDialog.Content>
      </ConfirmDialog.Root>
    </ActionForm.Root>
  );
};
