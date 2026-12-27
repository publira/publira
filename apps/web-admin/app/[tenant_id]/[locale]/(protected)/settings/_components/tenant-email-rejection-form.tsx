import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import type { TenantEmailRejectionSettings } from "#lib/tenant-email-rejection-settings";

import { updateTenantEmailRejectionAction } from "../_lib/email-rejection-actions";
import * as SettingsCard from "./settings-card";
import { TenantEmailRejectionFields } from "./tenant-email-rejection-fields";

const ZERO = 0n;

interface TenantEmailRejectionFormProps {
  canEdit: boolean;
  /**
   * Whether the platform policy names a disposable-domain list, absent when
   * the setting was not read.
   */
  disposableDomainListAvailable?: boolean;
  /**
   * The saved setting, absent when it was not read: on a failed read, and for
   * anyone but a tenant administrator, whom the API does not answer.
   */
  initialSettings?: TenantEmailRejectionSettings;
  loadErrorMessage?: string;
  tenantId: string;
}

export const TenantEmailRejectionForm = ({
  canEdit,
  disposableDomainListAvailable,
  initialSettings,
  loadErrorMessage,
  tenantId,
}: TenantEmailRejectionFormProps) => {
  const stored = initialSettings
    ? { ...initialSettings, revision: String(initialSettings.revision) }
    : undefined;

  return (
    <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message message="admin.settings.email_rejection.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.settings.email_rejection.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <SettingsCard.Form action={updateTenantEmailRejectionAction}>
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input
          name="revision"
          type="hidden"
          value={String(initialSettings?.revision ?? ZERO)}
        />

        <SettingsCard.Fieldset>
          <StoredFields stored={stored}>
            <TenantEmailRejectionFields
              disposableDomainListAvailable={disposableDomainListAvailable}
              initialSettings={initialSettings}
            />
          </StoredFields>
        </SettingsCard.Fieldset>

        <SettingsCard.Notices>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.settings.email_rejection.load_error_hint" />
          </Suspense>
        </SettingsCard.Notices>

        <SettingsCard.Actions>
          <Suspense fallback={<SkeletonButton className="w-56" />}>
            <SettingsCard.Submit>
              <SettingsCard.SubmitLabel>
                <Message message="admin.settings.email_rejection.submit" />
              </SettingsCard.SubmitLabel>
            </SettingsCard.Submit>
          </Suspense>
        </SettingsCard.Actions>
      </SettingsCard.Form>
    </SettingsCard.Root>
  );
};
