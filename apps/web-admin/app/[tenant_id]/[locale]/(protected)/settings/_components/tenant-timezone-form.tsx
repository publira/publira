import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as Combobox from "@publira/ui-components/combobox";
import * as Field from "@publira/ui-components/field";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";

import { updateTenantTimezoneAction } from "../_lib/timezone-actions";
import * as SettingsCard from "./settings-card";
import { TenantTimezoneCombobox } from "./tenant-timezone-combobox";

interface TenantTimezoneFormProps {
  canEdit: boolean;
  /** The saved zone, absent when the read failed. */
  initialTimezone?: string;
  loadErrorMessage?: string;
  tenantId: string;
}

export const TenantTimezoneForm = ({
  canEdit,
  initialTimezone,
  loadErrorMessage,
  tenantId,
}: TenantTimezoneFormProps) => (
  <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
            <Message message="admin.settings.timezone.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.timezone.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <SettingsCard.Form action={updateTenantTimezoneAction}>
      <input name="tenant_id" type="hidden" value={tenantId} />

      <SettingsCard.Fieldset>
        <StoredFields stored={initialTimezone}>
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                <Message message="admin.settings.timezone.label" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <TenantTimezoneCombobox initialTimezone={initialTimezone}>
                <Combobox.Popup>
                  <Combobox.Empty>
                    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                      <Message message="admin.settings.timezone.empty" />
                    </Suspense>
                  </Combobox.Empty>
                  <Combobox.Items />
                </Combobox.Popup>
              </TenantTimezoneCombobox>
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.settings.timezone.field_description" />
                </Suspense>
              </Field.Description>
            </Field.Content>
          </Field.Root>
        </StoredFields>
      </SettingsCard.Fieldset>

      <SettingsCard.Notices>
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="admin.settings.timezone.load_error_hint" />
        </Suspense>
      </SettingsCard.Notices>

      <SettingsCard.Actions>
        <Suspense fallback={<SkeletonButton className="w-32" />}>
          <SettingsCard.Submit>
            <SettingsCard.SubmitLabel>
              <Message message="admin.settings.timezone.submit" />
            </SettingsCard.SubmitLabel>
          </SettingsCard.Submit>
        </Suspense>
      </SettingsCard.Actions>
    </SettingsCard.Form>
  </SettingsCard.Root>
);
