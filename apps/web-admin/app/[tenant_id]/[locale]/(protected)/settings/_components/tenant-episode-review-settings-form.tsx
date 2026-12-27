import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as Field from "@publira/ui-components/field";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";

import { updateTenantEpisodeReviewSettingsAction } from "../_lib/episode-review-settings-actions";
import * as EpisodeReviewSwitch from "./episode-review-switch";
import * as SettingsCard from "./settings-card";

const FORM_ID = "tenant-episode-review-settings-form";

interface TenantEpisodeReviewSettingsFormProps {
  canEdit: boolean;
  /** The saved choice, absent when the read failed. */
  initialEpisodeReviewRequired?: boolean;
  loadErrorMessage?: string;
  tenantId: string;
}

/**
 * Whether episodes wait for approval. Switching it moves every scheduled
 * episode into or out of review, so its save button asks first and says which.
 */
export const TenantEpisodeReviewSettingsForm = ({
  canEdit,
  initialEpisodeReviewRequired,
  loadErrorMessage,
  tenantId,
}: TenantEpisodeReviewSettingsFormProps) => {
  const submitLabel = (
    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
      <SettingsCard.SubmitLabel>
        <Message message="admin.settings.episode_review.submit" />
      </SettingsCard.SubmitLabel>
    </Suspense>
  );

  return (
    <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
              <Message message="admin.settings.episode_review.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.settings.episode_review.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <SettingsCard.Form
        action={updateTenantEpisodeReviewSettingsAction}
        id={FORM_ID}
      >
        <input name="tenant_id" type="hidden" value={tenantId} />

        <StoredFields stored={initialEpisodeReviewRequired}>
          <EpisodeReviewSwitch.Root
            saved={initialEpisodeReviewRequired ?? false}
          >
            <SettingsCard.Fieldset>
              <Field.Root>
                <div className="flex items-center gap-2">
                  <EpisodeReviewSwitch.Checkbox
                    name="episode_review_required"
                    value="on"
                  />
                  <Field.Label>
                    <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
                      <Message message="admin.settings.episode_review.required_label" />
                    </Suspense>
                  </Field.Label>
                </div>
                <Field.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                    <Message message="admin.settings.episode_review.required_description" />
                  </Suspense>
                </Field.Description>
              </Field.Root>
            </SettingsCard.Fieldset>

            <SettingsCard.Notices>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                <Message message="admin.settings.episode_review.load_error_hint" />
              </Suspense>
            </SettingsCard.Notices>

            <SettingsCard.Actions>
              <EpisodeReviewSwitch.WhenChanging change="none">
                <SettingsCard.Submit>{submitLabel}</SettingsCard.Submit>
              </EpisodeReviewSwitch.WhenChanging>

              <EpisodeReviewSwitch.WhenChanging change="turnOn">
                <SettingsCard.Fieldset>
                  <ConfirmButton.Dialog form={FORM_ID}>
                    <ConfirmButton.Trigger variant="default">
                      {submitLabel}
                    </ConfirmButton.Trigger>
                    <ConfirmButton.Content>
                      <ConfirmButton.Header>
                        <ConfirmButton.Title>
                          <Suspense
                            fallback={<SkeletonLine className="h-5 w-48" />}
                          >
                            <Message message="admin.settings.episode_review.confirm_on_title" />
                          </Suspense>
                        </ConfirmButton.Title>
                        <ConfirmButton.Description>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-72" />}
                          >
                            <Message message="admin.settings.episode_review.confirm_on_description" />
                          </Suspense>
                        </ConfirmButton.Description>
                      </ConfirmButton.Header>
                      <ConfirmButton.Footer>
                        <Suspense
                          fallback={<SkeletonButton className="w-32" />}
                        >
                          <ConfirmButton.Action variant="default">
                            <Message message="admin.settings.episode_review.confirm_on_action" />
                          </ConfirmButton.Action>
                        </Suspense>
                      </ConfirmButton.Footer>
                    </ConfirmButton.Content>
                  </ConfirmButton.Dialog>
                </SettingsCard.Fieldset>
              </EpisodeReviewSwitch.WhenChanging>

              <EpisodeReviewSwitch.WhenChanging change="turnOff">
                <SettingsCard.Fieldset>
                  <ConfirmButton.Dialog form={FORM_ID}>
                    <ConfirmButton.Trigger variant="default">
                      {submitLabel}
                    </ConfirmButton.Trigger>
                    <ConfirmButton.Content>
                      <ConfirmButton.Header>
                        <ConfirmButton.Title>
                          <Suspense
                            fallback={<SkeletonLine className="h-5 w-48" />}
                          >
                            <Message message="admin.settings.episode_review.confirm_off_title" />
                          </Suspense>
                        </ConfirmButton.Title>
                        <ConfirmButton.Description>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-72" />}
                          >
                            <Message message="admin.settings.episode_review.confirm_off_description" />
                          </Suspense>
                        </ConfirmButton.Description>
                      </ConfirmButton.Header>
                      <ConfirmButton.Footer>
                        <Suspense
                          fallback={<SkeletonButton className="w-32" />}
                        >
                          <ConfirmButton.Action variant="default">
                            <Message message="admin.settings.episode_review.confirm_off_action" />
                          </ConfirmButton.Action>
                        </Suspense>
                      </ConfirmButton.Footer>
                    </ConfirmButton.Content>
                  </ConfirmButton.Dialog>
                </SettingsCard.Fieldset>
              </EpisodeReviewSwitch.WhenChanging>
            </SettingsCard.Actions>
          </EpisodeReviewSwitch.Root>
        </StoredFields>
      </SettingsCard.Form>
    </SettingsCard.Root>
  );
};
