import { getLocaleLabel } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";

import type { EpisodeTarget } from "../episode-edit-types";
import { EpisodeTargetFields } from "./episode-target-fields";

interface EpisodeTranslationDeleteButtonProps {
  action: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  target: EpisodeTarget;
  translationLocale: Locale;
}

/**
 * Deletes the title on screen once staff confirm it. Success leaves for the
 * episode's default translation, which raises the toast.
 */
export const EpisodeTranslationDeleteButton = ({
  action,
  target,
  translationLocale,
}: EpisodeTranslationDeleteButtonProps) => {
  const language = getLocaleLabel(translationLocale);

  return (
    <ConfirmButton.Root action={action}>
      <EpisodeTargetFields target={target} />
      <input
        name="translation_locale"
        type="hidden"
        value={translationLocale}
      />
      <Suspense fallback={<SkeletonButton className="w-34" size="sm" />}>
        <ConfirmButton.Trigger size="sm">
          <ActionForm.Idle>
            <Message message="admin.series.episodes.translations.delete_action" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="admin.series.episodes.translations.deleting" />
          </ActionForm.Pending>
        </ConfirmButton.Trigger>
      </Suspense>
      <ConfirmButton.Content>
        <ConfirmButton.Header>
          <ConfirmButton.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message
                message="admin.series.episodes.translations.delete_confirm_title"
                values={{ language }}
              />
            </Suspense>
          </ConfirmButton.Title>
          <ConfirmButton.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message
                message="admin.series.episodes.translations.delete_confirm_description"
                values={{ language }}
              />
            </Suspense>
          </ConfirmButton.Description>
        </ConfirmButton.Header>
        <ConfirmButton.Footer>
          <Suspense fallback={<SkeletonButton className="w-20" />}>
            <ConfirmButton.Action>
              <Message message="admin.series.episodes.translations.delete_confirm_action" />
            </ConfirmButton.Action>
          </Suspense>
        </ConfirmButton.Footer>
      </ConfirmButton.Content>
    </ConfirmButton.Root>
  );
};
