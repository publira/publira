import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { Checkbox } from "@publira/ui-components/checkbox";
import * as Field from "@publira/ui-components/field";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import type { TenantCreatorPageSettings } from "#lib/tenant-creator-page-settings";

import { updateTenantCreatorPageSettingsAction } from "../_lib/creator-page-settings-actions";
import * as SettingsCard from "./settings-card";

interface TenantCreatorPageSettingsFormProps {
  canEdit: boolean;
  /** The saved switches, absent when the read failed. */
  initialSettings?: TenantCreatorPageSettings;
  loadErrorMessage?: string;
  tenantId: string;
}

export const TenantCreatorPageSettingsForm = ({
  canEdit,
  initialSettings,
  loadErrorMessage,
  tenantId,
}: TenantCreatorPageSettingsFormProps) => {
  const pagesOn = initialSettings?.creatorPagesEnabled ?? false;
  const salesOn = initialSettings?.creatorPagesShowSales ?? false;

  return (
    <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
              <Message message="admin.settings.creator_pages.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.settings.creator_pages.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <SettingsCard.Form action={updateTenantCreatorPageSettingsAction}>
        <input name="tenant_id" type="hidden" value={tenantId} />

        <SettingsCard.Fieldset>
          <StoredFields stored={initialSettings}>
            <Field.Root>
              <div className="flex items-center gap-2">
                <Checkbox
                  defaultChecked={pagesOn}
                  name="creator_pages_enabled"
                  value="on"
                />
                <Field.Label>
                  <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
                    <Message message="admin.settings.creator_pages.enabled_label" />
                  </Suspense>
                </Field.Label>
              </div>
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.settings.creator_pages.enabled_description" />
                </Suspense>
              </Field.Description>
            </Field.Root>

            <Field.Root>
              <div className="flex items-center gap-2">
                <Checkbox
                  defaultChecked={salesOn}
                  name="creator_pages_show_sales"
                  value="on"
                />
                <Field.Label>
                  <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                    <Message message="admin.settings.creator_pages.show_sales_label" />
                  </Suspense>
                </Field.Label>
              </div>
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.settings.creator_pages.show_sales_description" />
                </Suspense>
              </Field.Description>
            </Field.Root>
          </StoredFields>
        </SettingsCard.Fieldset>

        <SettingsCard.Notices>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.settings.creator_pages.load_error_hint" />
          </Suspense>
        </SettingsCard.Notices>

        <SettingsCard.Actions>
          <Suspense fallback={<SkeletonButton className="w-64" />}>
            <SettingsCard.Submit>
              <SettingsCard.SubmitLabel>
                <Message message="admin.settings.creator_pages.submit" />
              </SettingsCard.SubmitLabel>
            </SettingsCard.Submit>
          </Suspense>
        </SettingsCard.Actions>
      </SettingsCard.Form>
    </SettingsCard.Root>
  );
};
