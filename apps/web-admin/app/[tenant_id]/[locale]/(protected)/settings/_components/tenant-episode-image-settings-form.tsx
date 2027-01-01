import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import type { TenantEpisodeImageSettings } from "#lib/tenant-episode-image-settings";

import { updateTenantEpisodeImageSettingsAction } from "../_lib/episode-image-settings-actions";
import * as SettingSwitch from "./setting-switch";
import * as SettingsCard from "./settings-card";

const FORM_ID = "tenant-episode-image-settings-form";

const ZERO = 0n;

interface TenantEpisodeImageSettingsFormProps {
  canEdit: boolean;
  /** The saved setting, absent when the read failed. */
  initialSettings?: TenantEpisodeImageSettings;
  loadErrorMessage?: string;
  /**
   * Whether the install can shuffle pages, absent when the read failed. Where
   * it cannot, the setting can still be turned off.
   */
  pageShufflingAvailable?: boolean;
  tenantId: string;
}

/**
 * Whether episode pages are delivered as shuffled tiles. Turning it on breaks
 * the pages for a reader whose app does not put the tiles together, so its save
 * button asks first.
 */
export const TenantEpisodeImageSettingsForm = ({
  canEdit,
  initialSettings,
  loadErrorMessage,
  pageShufflingAvailable,
  tenantId,
}: TenantEpisodeImageSettingsFormProps) => {
  const pagesShuffled = initialSettings?.pagesShuffled ?? false;
  const unavailable = pageShufflingAvailable === false;

  const stored = initialSettings
    ? { ...initialSettings, revision: String(initialSettings.revision) }
    : undefined;

  const submitLabel = (
    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
      <SettingsCard.SubmitLabel>
        <Message message="admin.settings.episode_images.submit" />
      </SettingsCard.SubmitLabel>
    </Suspense>
  );

  return (
    <SettingsCard.Root
      canEdit={canEdit}
      disabled={unavailable && !pagesShuffled}
      loadErrorMessage={loadErrorMessage}
    >
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
              <Message message="admin.settings.episode_images.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.settings.episode_images.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <SettingsCard.Form
        action={updateTenantEpisodeImageSettingsAction}
        id={FORM_ID}
      >
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input
          name="revision"
          type="hidden"
          value={String(initialSettings?.revision ?? ZERO)}
        />

        <StoredFields stored={stored}>
          <SettingSwitch.Root saved={pagesShuffled}>
            <SettingsCard.Fieldset>
              <Field.Root>
                <div className="flex items-center gap-2">
                  <SettingSwitch.Checkbox name="pages_shuffled" value="on" />
                  <Field.Label>
                    <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
                      <Message message="admin.settings.episode_images.shuffled_label" />
                    </Suspense>
                  </Field.Label>
                </div>
                <Field.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                    <Message message="admin.settings.episode_images.shuffled_description" />
                  </Suspense>
                </Field.Description>
                <Field.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                    <Message message="admin.settings.episode_images.shuffled_app_description" />
                  </Suspense>
                </Field.Description>
              </Field.Root>
            </SettingsCard.Fieldset>

            {unavailable ? (
              <FormMessage variant="warning">
                <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                  {pagesShuffled ? (
                    <Message message="admin.settings.episode_images.unavailable_while_on" />
                  ) : (
                    <Message message="admin.settings.episode_images.errors.processor_not_configured" />
                  )}
                </Suspense>
              </FormMessage>
            ) : null}

            <SettingsCard.Notices>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                <Message message="admin.settings.episode_images.load_error_hint" />
              </Suspense>
            </SettingsCard.Notices>

            <SettingsCard.Actions>
              <SettingSwitch.WhenChanging change="none">
                <SettingsCard.Submit>{submitLabel}</SettingsCard.Submit>
              </SettingSwitch.WhenChanging>

              <SettingSwitch.WhenChanging change="turnOff">
                <SettingsCard.Submit>{submitLabel}</SettingsCard.Submit>
              </SettingSwitch.WhenChanging>

              <SettingSwitch.WhenChanging change="turnOn">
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
                            <Message message="admin.settings.episode_images.confirm_title" />
                          </Suspense>
                        </ConfirmButton.Title>
                        <ConfirmButton.Description>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-72" />}
                          >
                            <Message message="admin.settings.episode_images.confirm_description" />
                          </Suspense>
                        </ConfirmButton.Description>
                      </ConfirmButton.Header>
                      <ConfirmButton.Footer>
                        <Suspense
                          fallback={<SkeletonButton className="w-32" />}
                        >
                          <ConfirmButton.Action variant="default">
                            <Message message="admin.settings.episode_images.confirm_action" />
                          </ConfirmButton.Action>
                        </Suspense>
                      </ConfirmButton.Footer>
                    </ConfirmButton.Content>
                  </ConfirmButton.Dialog>
                </SettingsCard.Fieldset>
              </SettingSwitch.WhenChanging>
            </SettingsCard.Actions>
          </SettingSwitch.Root>
        </StoredFields>
      </SettingsCard.Form>
    </SettingsCard.Root>
  );
};
