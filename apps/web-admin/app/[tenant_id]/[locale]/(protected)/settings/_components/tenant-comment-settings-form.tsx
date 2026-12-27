import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { RadioGroup } from "@publira/ui-components/radio-group";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import type { TenantCommentSettings } from "#lib/tenant-comment-settings";
import { MAX_TENANT_COMMENT_AUTO_HIDE_REPORT_THRESHOLD } from "#lib/tenant-comment-settings-shared";

import { updateTenantCommentSettingsAction } from "../_lib/comment-settings-actions";
import * as SettingsCard from "./settings-card";

interface TenantCommentSettingsFormProps {
  canEdit: boolean;
  /** The saved values, absent when the settings read failed. */
  initialSettings?: TenantCommentSettings;
  loadErrorMessage?: string;
  tenantId: string;
}

export const TenantCommentSettingsForm = ({
  canEdit,
  initialSettings,
  loadErrorMessage,
  tenantId,
}: TenantCommentSettingsFormProps) => (
  <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
            <Message message="admin.settings.comments.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.comments.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <SettingsCard.Form action={updateTenantCommentSettingsAction}>
      <input name="tenant_id" type="hidden" value={tenantId} />

      <SettingsCard.Fieldset>
        <StoredFields stored={initialSettings}>
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.settings.comments.mode_label" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              {/* Off first, then the two ways of being on. */}
              <RadioGroup
                defaultValue={initialSettings?.commentMode}
                items={[
                  {
                    description: (
                      <Suspense
                        fallback={<SkeletonLine className="h-3 w-64" />}
                      >
                        <Message message="admin.settings.comments.mode_options.disabled.description" />
                      </Suspense>
                    ),
                    label: (
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-32" />}
                      >
                        <Message message="admin.settings.comments.mode_options.disabled.label" />
                      </Suspense>
                    ),
                    value: "disabled",
                  },
                  {
                    description: (
                      <Suspense
                        fallback={<SkeletonLine className="h-3 w-64" />}
                      >
                        <Message message="admin.settings.comments.mode_options.immediate.description" />
                      </Suspense>
                    ),
                    label: (
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-32" />}
                      >
                        <Message message="admin.settings.comments.mode_options.immediate.label" />
                      </Suspense>
                    ),
                    value: "immediate",
                  },
                  {
                    description: (
                      <Suspense
                        fallback={<SkeletonLine className="h-3 w-64" />}
                      >
                        <Message message="admin.settings.comments.mode_options.approval_required.description" />
                      </Suspense>
                    ),
                    label: (
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-32" />}
                      >
                        <Message message="admin.settings.comments.mode_options.approval_required.label" />
                      </Suspense>
                    ),
                    value: "approval_required",
                  },
                ]}
                name="comment_mode"
              />
              <ActionForm.FieldError name="comment_mode" />
            </Field.Content>
          </Field.Root>

          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                <Message message="admin.settings.comments.auto_hide_label" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                className="sm:max-w-32"
                defaultValue={
                  initialSettings === undefined
                    ? ""
                    : String(initialSettings.autoHideReportThreshold)
                }
                inputMode="numeric"
                max={MAX_TENANT_COMMENT_AUTO_HIDE_REPORT_THRESHOLD}
                min={0}
                name="auto_hide_report_threshold"
                step={1}
                type="number"
              />
              <ActionForm.FieldError name="auto_hide_report_threshold" />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.settings.comments.auto_hide_description" />
                </Suspense>
              </Field.Description>
            </Field.Content>
          </Field.Root>
        </StoredFields>
      </SettingsCard.Fieldset>

      <SettingsCard.Notices>
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="admin.settings.comments.load_error_hint" />
        </Suspense>
      </SettingsCard.Notices>

      <SettingsCard.Actions>
        <Suspense fallback={<SkeletonButton className="w-48" />}>
          <SettingsCard.Submit>
            <SettingsCard.SubmitLabel>
              <Message message="admin.settings.comments.submit" />
            </SettingsCard.SubmitLabel>
          </SettingsCard.Submit>
        </Suspense>
      </SettingsCard.Actions>
    </SettingsCard.Form>
  </SettingsCard.Root>
);
