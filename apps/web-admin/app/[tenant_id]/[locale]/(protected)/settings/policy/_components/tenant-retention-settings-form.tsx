import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import {
  MAX_RETENTION_DAYS,
  MIN_CONTENT_EVENT_DAYS,
  MIN_POLICY_VALUE,
} from "#lib/tenant-policy-shared";
import type {
  TenantRetentionOverrides,
  TenantRetentionPeriods,
} from "#lib/tenant-retention-settings";

import { updateTenantRetentionSettingsAction } from "../_lib/actions";
import * as PolicyOverride from "./policy-override-group";
import * as RetentionShortening from "./retention-shortening";

const FORM_ID = "tenant-retention-settings-form";

interface TenantRetentionSettingsFormProps {
  canEdit: boolean;
  loadErrorMessage?: string;
  /** The periods every absent override follows, from the platform settings. */
  platformDefaults: TenantRetentionPeriods;
  overrides: TenantRetentionOverrides;
  /** The stored row's version, sent back so a stale save is refused. */
  revision: bigint;
  tenantId: string;
}

/**
 * A period with no override shows the platform default, so unticking opens a
 * value to adjust. A shorter period deletes records at the next purge, so its
 * save button asks first and names what goes.
 */
export const TenantRetentionSettingsForm = ({
  canEdit,
  loadErrorMessage,
  overrides,
  platformDefaults,
  revision,
  tenantId,
}: TenantRetentionSettingsFormProps) => {
  // A failed read has no stored periods, so a save from here would write values
  // nobody chose. Editing stays closed until the read succeeds.
  const fieldsDisabled = !canEdit || Boolean(loadErrorMessage);

  // Absent when the read failed: the figures passed in then only stand in for
  // the stored ones.
  const stored = loadErrorMessage
    ? undefined
    : { overrides, platformDefaults, revision: String(revision) };

  const submitLabel = (
    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
      <ActionForm.Idle>
        <Message message="admin.settings.policy.retention.submit" />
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
      <ActionForm.Root
        action={updateTenantRetentionSettingsAction}
        className="grid gap-4 sm:max-w-3xl"
        id={FORM_ID}
      >
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input name="revision" type="hidden" value={String(revision)} />

        <StoredFields stored={stored}>
          <RetentionShortening.Root
            overrides={overrides}
            platformDefaults={platformDefaults}
          >
            <ActionForm.Fieldset
              className="grid gap-4"
              disabled={fieldsDisabled}
            >
              <RetentionShortening.Period period="withdrawnCommentDays">
                <PolicyOverride.Legend>
                  <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                    <Message message="admin.settings.policy.retention.withdrawn_comment_legend" />
                  </Suspense>
                </PolicyOverride.Legend>
                <PolicyOverride.UseDefault>
                  <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                    <Message message="admin.settings.policy.use_platform_default" />
                  </Suspense>
                </PolicyOverride.UseDefault>
                <PolicyOverride.PlatformValue>
                  <Suspense fallback={<SkeletonLine className="h-3 w-40" />}>
                    <Message
                      message="admin.settings.policy.retention.platform_days"
                      values={{
                        days: platformDefaults.withdrawnCommentDays,
                      }}
                    />
                  </Suspense>
                </PolicyOverride.PlatformValue>
                <PolicyOverride.Values>
                  <Field.Root>
                    <Field.Label>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-20" />}
                      >
                        <Message message="admin.settings.policy.retention.days_label" />
                      </Suspense>
                    </Field.Label>
                    <Field.Content>
                      <RetentionShortening.DaysInput
                        inputMode="numeric"
                        max={MAX_RETENTION_DAYS}
                        min={MIN_POLICY_VALUE}
                        name="withdrawn_comment_days"
                        period="withdrawnCommentDays"
                        step={1}
                      />
                    </Field.Content>
                  </Field.Root>
                </PolicyOverride.Values>
              </RetentionShortening.Period>

              <RetentionShortening.Period period="contentEventDays">
                <PolicyOverride.Legend>
                  <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                    <Message message="admin.settings.policy.retention.content_event_legend" />
                  </Suspense>
                </PolicyOverride.Legend>
                <PolicyOverride.UseDefault>
                  <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                    <Message message="admin.settings.policy.use_platform_default" />
                  </Suspense>
                </PolicyOverride.UseDefault>
                <PolicyOverride.PlatformValue>
                  <Suspense fallback={<SkeletonLine className="h-3 w-40" />}>
                    <Message
                      message="admin.settings.policy.retention.platform_days"
                      values={{ days: platformDefaults.contentEventDays }}
                    />
                  </Suspense>
                </PolicyOverride.PlatformValue>
                <PolicyOverride.Values>
                  <Field.Root>
                    <Field.Label>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-20" />}
                      >
                        <Message message="admin.settings.policy.retention.days_label" />
                      </Suspense>
                    </Field.Label>
                    <Field.Content>
                      <RetentionShortening.DaysInput
                        inputMode="numeric"
                        max={MAX_RETENTION_DAYS}
                        min={MIN_CONTENT_EVENT_DAYS}
                        name="content_event_days"
                        period="contentEventDays"
                        step={1}
                      />
                    </Field.Content>
                  </Field.Root>
                </PolicyOverride.Values>
              </RetentionShortening.Period>

              <RetentionShortening.Period period="dailyRankingSnapshotDays">
                <PolicyOverride.Legend>
                  <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
                    <Message message="admin.settings.policy.retention.daily_ranking_legend" />
                  </Suspense>
                </PolicyOverride.Legend>
                <PolicyOverride.UseDefault>
                  <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                    <Message message="admin.settings.policy.use_platform_default" />
                  </Suspense>
                </PolicyOverride.UseDefault>
                <PolicyOverride.PlatformValue>
                  <Suspense fallback={<SkeletonLine className="h-3 w-40" />}>
                    <Message
                      message="admin.settings.policy.retention.platform_days"
                      values={{
                        days: platformDefaults.dailyRankingSnapshotDays,
                      }}
                    />
                  </Suspense>
                </PolicyOverride.PlatformValue>
                <PolicyOverride.Values>
                  <Field.Root>
                    <Field.Label>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-20" />}
                      >
                        <Message message="admin.settings.policy.retention.days_label" />
                      </Suspense>
                    </Field.Label>
                    <Field.Content>
                      <RetentionShortening.DaysInput
                        inputMode="numeric"
                        max={MAX_RETENTION_DAYS}
                        min={MIN_POLICY_VALUE}
                        name="daily_ranking_snapshot_days"
                        period="dailyRankingSnapshotDays"
                        step={1}
                      />
                    </Field.Content>
                  </Field.Root>
                </PolicyOverride.Values>
              </RetentionShortening.Period>

              <RetentionShortening.Period period="weeklyRankingSnapshotDays">
                <PolicyOverride.Legend>
                  <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
                    <Message message="admin.settings.policy.retention.weekly_ranking_legend" />
                  </Suspense>
                </PolicyOverride.Legend>
                <PolicyOverride.UseDefault>
                  <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                    <Message message="admin.settings.policy.use_platform_default" />
                  </Suspense>
                </PolicyOverride.UseDefault>
                <PolicyOverride.PlatformValue>
                  <Suspense fallback={<SkeletonLine className="h-3 w-40" />}>
                    <Message
                      message="admin.settings.policy.retention.platform_days"
                      values={{
                        days: platformDefaults.weeklyRankingSnapshotDays,
                      }}
                    />
                  </Suspense>
                </PolicyOverride.PlatformValue>
                <PolicyOverride.Values>
                  <Field.Root>
                    <Field.Label>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-20" />}
                      >
                        <Message message="admin.settings.policy.retention.days_label" />
                      </Suspense>
                    </Field.Label>
                    <Field.Content>
                      <RetentionShortening.DaysInput
                        inputMode="numeric"
                        max={MAX_RETENTION_DAYS}
                        min={MIN_POLICY_VALUE}
                        name="weekly_ranking_snapshot_days"
                        period="weeklyRankingSnapshotDays"
                        step={1}
                      />
                    </Field.Content>
                  </Field.Root>
                </PolicyOverride.Values>
              </RetentionShortening.Period>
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
                  <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                    <Message message="admin.settings.policy.retention.load_error_hint" />
                  </Suspense>
                </span>
              </FormMessage>
            ) : null}

            <div className="mt-2 flex justify-end">
              <RetentionShortening.WhenNone>
                <ActionForm.Submit disabled={fieldsDisabled}>
                  {submitLabel}
                </ActionForm.Submit>
              </RetentionShortening.WhenNone>

              <RetentionShortening.WhenShortened>
                <ActionForm.Fieldset disabled={fieldsDisabled}>
                  <ConfirmDialog.Root>
                    <RetentionShortening.ConfirmTrigger>
                      {submitLabel}
                    </RetentionShortening.ConfirmTrigger>
                    <ConfirmDialog.Content>
                      <ConfirmDialog.Header>
                        <ConfirmDialog.Title>
                          <Suspense
                            fallback={<SkeletonLine className="h-5 w-48" />}
                          >
                            <Message message="admin.settings.policy.retention.confirm_title" />
                          </Suspense>
                        </ConfirmDialog.Title>
                        <ConfirmDialog.Description>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-72" />}
                          >
                            <Message message="admin.settings.policy.retention.confirm_description" />
                          </Suspense>
                          <RetentionShortening.WhenShortened period="withdrawnCommentDays">
                            <span className="mt-1 block font-medium text-foreground">
                              <Suspense
                                fallback={<SkeletonLine className="h-4 w-40" />}
                              >
                                <Message message="admin.settings.policy.retention.withdrawn_comment_legend" />
                              </Suspense>
                            </span>
                          </RetentionShortening.WhenShortened>
                          <RetentionShortening.WhenShortened period="contentEventDays">
                            <span className="mt-1 block font-medium text-foreground">
                              <Suspense
                                fallback={<SkeletonLine className="h-4 w-40" />}
                              >
                                <Message message="admin.settings.policy.retention.content_event_legend" />
                              </Suspense>
                            </span>
                          </RetentionShortening.WhenShortened>
                          <RetentionShortening.WhenShortened period="dailyRankingSnapshotDays">
                            <span className="mt-1 block font-medium text-foreground">
                              <Suspense
                                fallback={<SkeletonLine className="h-4 w-40" />}
                              >
                                <Message message="admin.settings.policy.retention.daily_ranking_legend" />
                              </Suspense>
                            </span>
                          </RetentionShortening.WhenShortened>
                          <RetentionShortening.WhenShortened period="weeklyRankingSnapshotDays">
                            <span className="mt-1 block font-medium text-foreground">
                              <Suspense
                                fallback={<SkeletonLine className="h-4 w-40" />}
                              >
                                <Message message="admin.settings.policy.retention.weekly_ranking_legend" />
                              </Suspense>
                            </span>
                          </RetentionShortening.WhenShortened>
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
                          <ConfirmDialog.Action form={FORM_ID}>
                            <Message message="admin.settings.policy.retention.confirm_action" />
                          </ConfirmDialog.Action>
                        </Suspense>
                      </ConfirmDialog.Footer>
                    </ConfirmDialog.Content>
                  </ConfirmDialog.Root>
                </ActionForm.Fieldset>
              </RetentionShortening.WhenShortened>
            </div>
          </RetentionShortening.Root>
        </StoredFields>
      </ActionForm.Root>
    </ConsoleSection.Root>
  );
};
