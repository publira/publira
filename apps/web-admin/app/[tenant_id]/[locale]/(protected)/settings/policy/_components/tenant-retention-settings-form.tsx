import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import { MIN_CONTENT_EVENT_DAYS } from "#lib/tenant-policy-shared";
import type { TenantRetentionSettings } from "#lib/tenant-retention-settings";

import * as SettingsCard from "../../_components/settings-card";
import { updateTenantRetentionSettingsAction } from "../_lib/actions";
import * as RetentionShortening from "./retention-shortening";

const FORM_ID = "tenant-retention-settings-form";

interface TenantRetentionSettingsFormProps {
  canEdit: boolean;
  /** What the tenant and the platform have stored, absent when the read failed. */
  initialSettings?: TenantRetentionSettings;
  loadErrorMessage?: string;
  tenantId: string;
}

const RetentionPeriodFields = () => (
  <>
    <RetentionShortening.Period
      name="withdrawn_comment_days"
      period="withdrawnCommentDays"
    >
      <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
        <Message message="admin.settings.policy.retention.withdrawn_comment_legend" />
      </Suspense>
    </RetentionShortening.Period>

    <RetentionShortening.Period
      min={MIN_CONTENT_EVENT_DAYS}
      name="content_event_days"
      period="contentEventDays"
    >
      <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
        <Message message="admin.settings.policy.retention.content_event_legend" />
      </Suspense>
    </RetentionShortening.Period>

    <RetentionShortening.Period
      name="daily_ranking_snapshot_days"
      period="dailyRankingSnapshotDays"
    >
      <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
        <Message message="admin.settings.policy.retention.daily_ranking_legend" />
      </Suspense>
    </RetentionShortening.Period>

    <RetentionShortening.Period
      name="weekly_ranking_snapshot_days"
      period="weeklyRankingSnapshotDays"
    >
      <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
        <Message message="admin.settings.policy.retention.weekly_ranking_legend" />
      </Suspense>
    </RetentionShortening.Period>
  </>
);

/**
 * A period with no override shows the platform default, so unticking opens a
 * value to adjust. A shorter period deletes records at the next purge, so its
 * save button asks first and names what goes.
 */
export const TenantRetentionSettingsForm = ({
  canEdit,
  initialSettings,
  loadErrorMessage,
  tenantId,
}: TenantRetentionSettingsFormProps) => {
  const submitLabel = (
    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
      <SettingsCard.SubmitLabel>
        <Message message="admin.settings.policy.retention.submit" />
      </SettingsCard.SubmitLabel>
    </Suspense>
  );

  const notices = (
    <SettingsCard.Notices>
      <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
        <Message message="admin.settings.policy.retention.load_error_hint" />
      </Suspense>
    </SettingsCard.Notices>
  );

  return (
    <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
              <Message message="admin.settings.policy.retention.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.settings.policy.retention.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <SettingsCard.Form
        action={updateTenantRetentionSettingsAction}
        className="sm:max-w-3xl"
        id={FORM_ID}
      >
        <input name="tenant_id" type="hidden" value={tenantId} />

        {initialSettings ? (
          <StoredFields
            stored={{
              overrides: initialSettings.overrides,
              platformDefaults: initialSettings.platformDefaults,
              revision: String(initialSettings.revision),
            }}
          >
            {/* Sent back so a stale save is refused. */}
            <input
              name="revision"
              type="hidden"
              value={String(initialSettings.revision)}
            />
            <RetentionShortening.Root
              overrides={initialSettings.overrides}
              platformDefaults={initialSettings.platformDefaults}
            >
              <SettingsCard.Fieldset>
                <RetentionPeriodFields />
              </SettingsCard.Fieldset>

              {notices}

              <SettingsCard.Actions>
                <RetentionShortening.WhenNone>
                  <SettingsCard.Submit>{submitLabel}</SettingsCard.Submit>
                </RetentionShortening.WhenNone>

                <RetentionShortening.WhenShortened>
                  <SettingsCard.Fieldset>
                    <ConfirmButton.Dialog form={FORM_ID}>
                      <RetentionShortening.ConfirmTrigger>
                        {submitLabel}
                      </RetentionShortening.ConfirmTrigger>
                      <ConfirmButton.Content>
                        <ConfirmButton.Header>
                          <ConfirmButton.Title>
                            <Suspense
                              fallback={<SkeletonLine className="h-5 w-48" />}
                            >
                              <Message message="admin.settings.policy.retention.confirm_title" />
                            </Suspense>
                          </ConfirmButton.Title>
                          <ConfirmButton.Description>
                            <Suspense
                              fallback={<SkeletonLine className="h-4 w-72" />}
                            >
                              <Message message="admin.settings.policy.retention.confirm_description" />
                            </Suspense>
                            <RetentionShortening.WhenShortened period="withdrawnCommentDays">
                              <span className="mt-1 block font-medium text-foreground">
                                <Suspense
                                  fallback={
                                    <SkeletonLine className="h-4 w-40" />
                                  }
                                >
                                  <Message message="admin.settings.policy.retention.withdrawn_comment_legend" />
                                </Suspense>
                              </span>
                            </RetentionShortening.WhenShortened>
                            <RetentionShortening.WhenShortened period="contentEventDays">
                              <span className="mt-1 block font-medium text-foreground">
                                <Suspense
                                  fallback={
                                    <SkeletonLine className="h-4 w-40" />
                                  }
                                >
                                  <Message message="admin.settings.policy.retention.content_event_legend" />
                                </Suspense>
                              </span>
                            </RetentionShortening.WhenShortened>
                            <RetentionShortening.WhenShortened period="dailyRankingSnapshotDays">
                              <span className="mt-1 block font-medium text-foreground">
                                <Suspense
                                  fallback={
                                    <SkeletonLine className="h-4 w-40" />
                                  }
                                >
                                  <Message message="admin.settings.policy.retention.daily_ranking_legend" />
                                </Suspense>
                              </span>
                            </RetentionShortening.WhenShortened>
                            <RetentionShortening.WhenShortened period="weeklyRankingSnapshotDays">
                              <span className="mt-1 block font-medium text-foreground">
                                <Suspense
                                  fallback={
                                    <SkeletonLine className="h-4 w-40" />
                                  }
                                >
                                  <Message message="admin.settings.policy.retention.weekly_ranking_legend" />
                                </Suspense>
                              </span>
                            </RetentionShortening.WhenShortened>
                          </ConfirmButton.Description>
                        </ConfirmButton.Header>
                        <ConfirmButton.Footer>
                          <Suspense
                            fallback={<SkeletonButton className="w-32" />}
                          >
                            <ConfirmButton.Action>
                              <Message message="admin.settings.policy.retention.confirm_action" />
                            </ConfirmButton.Action>
                          </Suspense>
                        </ConfirmButton.Footer>
                      </ConfirmButton.Content>
                    </ConfirmButton.Dialog>
                  </SettingsCard.Fieldset>
                </RetentionShortening.WhenShortened>
              </SettingsCard.Actions>
            </RetentionShortening.Root>
          </StoredFields>
        ) : (
          <>
            {notices}
            <SettingsCard.Actions>
              <SettingsCard.Submit>{submitLabel}</SettingsCard.Submit>
            </SettingsCard.Actions>
          </>
        )}
      </SettingsCard.Form>
    </SettingsCard.Root>
  );
};
