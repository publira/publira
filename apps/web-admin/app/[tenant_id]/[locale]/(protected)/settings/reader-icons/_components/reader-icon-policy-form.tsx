import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as Field from "@publira/ui-components/field";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";
import type { TenantReaderIconPolicy } from "#lib/reader-icon-settings-shared";

import * as SettingsCard from "../../_components/settings-card";
import { updateReaderIconPolicyAction } from "../_lib/actions";
import * as ReaderIconPolicySelection from "./reader-icon-policy-selection";

const FORM_ID = "reader-icon-policy-form";

interface ReaderIconPolicyFormProps {
  canEdit: boolean;
  /** The saved policy, absent when the read failed. */
  initialPolicy?: TenantReaderIconPolicy;
  loadErrorMessage?: string;
  tenantId: string;
}

/** The save button that asks first; `children` say which icons the save clears. */
const ClearingSubmit = ({ children }: { children: ReactNode }) => (
  <SettingsCard.Fieldset>
    <ConfirmButton.Dialog form={FORM_ID}>
      <ConfirmButton.Trigger variant="default">
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <SettingsCard.SubmitLabel>
            <Message message="admin.settings.reader_icons.policy.submit" />
          </SettingsCard.SubmitLabel>
        </Suspense>
      </ConfirmButton.Trigger>
      <ConfirmButton.Content>
        <ConfirmButton.Header>
          <ConfirmButton.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message message="admin.settings.reader_icons.policy.confirm_title" />
            </Suspense>
          </ConfirmButton.Title>
          <ConfirmButton.Description>{children}</ConfirmButton.Description>
        </ConfirmButton.Header>
        <ConfirmButton.Footer>
          <Suspense fallback={<SkeletonButton className="w-32" />}>
            <ConfirmButton.Action>
              <Message message="admin.settings.reader_icons.policy.confirm_action" />
            </ConfirmButton.Action>
          </Suspense>
        </ConfirmButton.Footer>
      </ConfirmButton.Content>
    </ConfirmButton.Dialog>
  </SettingsCard.Fieldset>
);

/**
 * Chooses what readers may show as an icon. Saving `preset` or `disabled` may
 * take icons down, so its save button asks first and says which icons go;
 * `upload` saves straight away.
 */
export const ReaderIconPolicyForm = ({
  canEdit,
  initialPolicy,
  loadErrorMessage,
  tenantId,
}: ReaderIconPolicyFormProps) => (
  <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
            <Message message="admin.settings.reader_icons.policy.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.reader_icons.policy.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <SettingsCard.Form action={updateReaderIconPolicyAction} id={FORM_ID}>
      <input name="tenant_id" type="hidden" value={tenantId} />

      <ReaderIconPolicySelection.Root key={initialPolicy} saved={initialPolicy}>
        <SettingsCard.Fieldset>
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.settings.reader_icons.policy.label" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              {/* From the widest choice to the narrowest. */}
              <ReaderIconPolicySelection.RadioGroup
                items={[
                  {
                    description: (
                      <Suspense
                        fallback={<SkeletonLine className="h-3 w-64" />}
                      >
                        <Message message="admin.settings.reader_icons.policy.options.upload.description" />
                      </Suspense>
                    ),
                    label: (
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-32" />}
                      >
                        <Message message="admin.settings.reader_icons.policy.options.upload.label" />
                      </Suspense>
                    ),
                    value: "upload",
                  },
                  {
                    description: (
                      <Suspense
                        fallback={<SkeletonLine className="h-3 w-64" />}
                      >
                        <Message message="admin.settings.reader_icons.policy.options.preset.description" />
                      </Suspense>
                    ),
                    label: (
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-32" />}
                      >
                        <Message message="admin.settings.reader_icons.policy.options.preset.label" />
                      </Suspense>
                    ),
                    value: "preset",
                  },
                  {
                    description: (
                      <Suspense
                        fallback={<SkeletonLine className="h-3 w-64" />}
                      >
                        <Message message="admin.settings.reader_icons.policy.options.disabled.description" />
                      </Suspense>
                    ),
                    label: (
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-32" />}
                      >
                        <Message message="admin.settings.reader_icons.policy.options.disabled.label" />
                      </Suspense>
                    ),
                    value: "disabled",
                  },
                ]}
                name="reader_icon_policy"
              />
            </Field.Content>
          </Field.Root>
        </SettingsCard.Fieldset>

        <SettingsCard.Notices>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.settings.reader_icons.policy.load_error_hint" />
          </Suspense>
        </SettingsCard.Notices>

        <SettingsCard.Actions>
          <ReaderIconPolicySelection.WhenClearing clearance="none">
            <SettingsCard.Submit>
              <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                <SettingsCard.SubmitLabel>
                  <Message message="admin.settings.reader_icons.policy.submit" />
                </SettingsCard.SubmitLabel>
              </Suspense>
            </SettingsCard.Submit>
          </ReaderIconPolicySelection.WhenClearing>

          <ReaderIconPolicySelection.WhenClearing clearance="uploads">
            <ClearingSubmit>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                <Message message="admin.settings.reader_icons.policy.confirm_clears_uploads" />
              </Suspense>
            </ClearingSubmit>
          </ReaderIconPolicySelection.WhenClearing>

          <ReaderIconPolicySelection.WhenClearing clearance="all">
            <ClearingSubmit>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                <Message message="admin.settings.reader_icons.policy.confirm_clears_all" />
              </Suspense>
            </ClearingSubmit>
          </ReaderIconPolicySelection.WhenClearing>
        </SettingsCard.Actions>
      </ReaderIconPolicySelection.Root>
    </SettingsCard.Form>
  </SettingsCard.Root>
);
