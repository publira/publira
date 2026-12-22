import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";

import { updateTenantEpisodeReviewSettingsAction } from "../_lib/actions";
import * as EpisodeReviewSwitch from "./episode-review-switch";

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
  // Without the saved choice a save would turn review off over a tenant that
  // requires it, so editing stays closed until the read succeeds.
  const fieldsDisabled = !canEdit || Boolean(loadErrorMessage);

  const submitLabel = (
    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
      <ActionForm.Idle>
        <Message message="admin.settings.episode_review.submit" />
      </ActionForm.Idle>
      <ActionForm.Pending>
        <Message message="admin.settings.saving" />
      </ActionForm.Pending>
    </Suspense>
  );

  return (
    <ConsoleSection.Root>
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
      <ActionForm.Root
        action={updateTenantEpisodeReviewSettingsAction}
        className="grid gap-4 sm:max-w-lg"
        id={FORM_ID}
      >
        <input name="tenant_id" type="hidden" value={tenantId} />

        <StoredFields stored={initialEpisodeReviewRequired}>
          <EpisodeReviewSwitch.Root
            saved={initialEpisodeReviewRequired ?? false}
          >
            <ActionForm.Fieldset
              className="grid gap-4"
              disabled={fieldsDisabled}
            >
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
            </ActionForm.Fieldset>

            {canEdit ? null : (
              <FormMessage variant="destructive">
                <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                  <Message message="admin.settings.admin_only" />
                </Suspense>
              </FormMessage>
            )}

            {loadErrorMessage ? (
              <FormMessage variant="destructive">
                <span className="block">{loadErrorMessage}</span>
                <span className="block">
                  <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                    <Message message="admin.settings.episode_review.load_error_hint" />
                  </Suspense>
                </span>
              </FormMessage>
            ) : null}

            <div className="mt-2 flex justify-end gap-2">
              <EpisodeReviewSwitch.WhenChanging change="none">
                <ActionForm.Submit disabled={fieldsDisabled}>
                  {submitLabel}
                </ActionForm.Submit>
              </EpisodeReviewSwitch.WhenChanging>

              <EpisodeReviewSwitch.WhenChanging change="turnOn">
                <ActionForm.Fieldset disabled={fieldsDisabled}>
                  <ConfirmDialog.Root>
                    <ConfirmDialog.Trigger render={<Button type="button" />}>
                      {submitLabel}
                    </ConfirmDialog.Trigger>
                    <ConfirmDialog.Content>
                      <ConfirmDialog.Header>
                        <ConfirmDialog.Title>
                          <Suspense
                            fallback={<SkeletonLine className="h-5 w-48" />}
                          >
                            <Message message="admin.settings.episode_review.confirm_on_title" />
                          </Suspense>
                        </ConfirmDialog.Title>
                        <ConfirmDialog.Description>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-72" />}
                          >
                            <Message message="admin.settings.episode_review.confirm_on_description" />
                          </Suspense>
                        </ConfirmDialog.Description>
                      </ConfirmDialog.Header>
                      <ConfirmDialog.Footer>
                        <Suspense
                          fallback={<SkeletonButton className="w-20" />}
                        >
                          <ConfirmDialog.Cancel>
                            <Message message="admin.common.cancel" />
                          </ConfirmDialog.Cancel>
                        </Suspense>
                        <Suspense
                          fallback={<SkeletonButton className="w-32" />}
                        >
                          <ConfirmDialog.Action
                            form={FORM_ID}
                            variant="default"
                          >
                            <Message message="admin.settings.episode_review.confirm_on_action" />
                          </ConfirmDialog.Action>
                        </Suspense>
                      </ConfirmDialog.Footer>
                    </ConfirmDialog.Content>
                  </ConfirmDialog.Root>
                </ActionForm.Fieldset>
              </EpisodeReviewSwitch.WhenChanging>

              <EpisodeReviewSwitch.WhenChanging change="turnOff">
                <ActionForm.Fieldset disabled={fieldsDisabled}>
                  <ConfirmDialog.Root>
                    <ConfirmDialog.Trigger render={<Button type="button" />}>
                      {submitLabel}
                    </ConfirmDialog.Trigger>
                    <ConfirmDialog.Content>
                      <ConfirmDialog.Header>
                        <ConfirmDialog.Title>
                          <Suspense
                            fallback={<SkeletonLine className="h-5 w-48" />}
                          >
                            <Message message="admin.settings.episode_review.confirm_off_title" />
                          </Suspense>
                        </ConfirmDialog.Title>
                        <ConfirmDialog.Description>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-72" />}
                          >
                            <Message message="admin.settings.episode_review.confirm_off_description" />
                          </Suspense>
                        </ConfirmDialog.Description>
                      </ConfirmDialog.Header>
                      <ConfirmDialog.Footer>
                        <Suspense
                          fallback={<SkeletonButton className="w-20" />}
                        >
                          <ConfirmDialog.Cancel>
                            <Message message="admin.common.cancel" />
                          </ConfirmDialog.Cancel>
                        </Suspense>
                        <Suspense
                          fallback={<SkeletonButton className="w-32" />}
                        >
                          <ConfirmDialog.Action
                            form={FORM_ID}
                            variant="default"
                          >
                            <Message message="admin.settings.episode_review.confirm_off_action" />
                          </ConfirmDialog.Action>
                        </Suspense>
                      </ConfirmDialog.Footer>
                    </ConfirmDialog.Content>
                  </ConfirmDialog.Root>
                </ActionForm.Fieldset>
              </EpisodeReviewSwitch.WhenChanging>
            </div>
          </EpisodeReviewSwitch.Root>
        </StoredFields>
      </ActionForm.Root>
    </ConsoleSection.Root>
  );
};
