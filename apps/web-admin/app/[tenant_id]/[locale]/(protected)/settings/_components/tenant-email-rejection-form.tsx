import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import type { TenantEmailRejectionSettings } from "#lib/tenant-email-rejection-settings";

import { updateTenantEmailRejectionAction } from "../_lib/email-rejection-actions";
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
  // A save replaces the whole list, so without the saved one it would empty
  // the tenant's list; editing stays closed until the read succeeds.
  const fieldsDisabled = !canEdit || initialSettings === undefined;

  const stored = initialSettings
    ? { ...initialSettings, revision: String(initialSettings.revision) }
    : undefined;

  return (
    <ConsoleSection.Root>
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
      <ActionForm.Root
        action={updateTenantEmailRejectionAction}
        className="grid gap-4 sm:max-w-lg"
      >
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input
          name="revision"
          type="hidden"
          value={String(initialSettings?.revision ?? ZERO)}
        />

        <ActionForm.Fieldset className="grid gap-4" disabled={fieldsDisabled}>
          <StoredFields stored={stored}>
            <TenantEmailRejectionFields
              disposableDomainListAvailable={disposableDomainListAvailable}
              initialSettings={initialSettings}
            />
          </StoredFields>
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
                <Message message="admin.settings.email_rejection.load_error_hint" />
              </Suspense>
            </span>
          </FormMessage>
        ) : null}

        <div className="mt-2 flex justify-end gap-2">
          <Suspense fallback={<SkeletonButton className="w-56" />}>
            <ActionForm.Submit disabled={fieldsDisabled}>
              <ActionForm.Idle>
                <Message message="admin.settings.email_rejection.submit" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="admin.settings.saving" />
              </ActionForm.Pending>
            </ActionForm.Submit>
          </Suspense>
        </div>
      </ActionForm.Root>
    </ConsoleSection.Root>
  );
};
