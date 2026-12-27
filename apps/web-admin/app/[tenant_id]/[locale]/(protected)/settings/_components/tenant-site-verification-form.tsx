import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import type { TenantSiteVerification } from "#lib/tenant-site-verification";

import { updateTenantSiteVerificationAction } from "../_lib/site-verification-actions";
import * as SettingsCard from "./settings-card";
import { TenantSiteVerificationFields } from "./tenant-site-verification-fields";

interface TenantSiteVerificationFormProps {
  canEdit: boolean;
  /**
   * The saved codes, absent when they were not read: on a failed read, and for
   * anyone but a tenant administrator, whom the API does not answer.
   */
  initialSiteVerification?: TenantSiteVerification;
  loadErrorMessage?: string;
  tenantId: string;
}

export const TenantSiteVerificationForm = ({
  canEdit,
  initialSiteVerification,
  loadErrorMessage,
  tenantId,
}: TenantSiteVerificationFormProps) => (
  <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="admin.settings.site_verification.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.site_verification.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <SettingsCard.Form action={updateTenantSiteVerificationAction}>
      <input name="tenant_id" type="hidden" value={tenantId} />

      <SettingsCard.Fieldset>
        <StoredFields stored={initialSiteVerification}>
          <TenantSiteVerificationFields
            initialSiteVerification={initialSiteVerification}
          />
        </StoredFields>
      </SettingsCard.Fieldset>

      <SettingsCard.Notices>
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="admin.settings.site_verification.load_error_hint" />
        </Suspense>
      </SettingsCard.Notices>

      <SettingsCard.Actions>
        <Suspense fallback={<SkeletonButton className="w-56" />}>
          <SettingsCard.Submit>
            <SettingsCard.SubmitLabel>
              <Message message="admin.settings.site_verification.submit" />
            </SettingsCard.SubmitLabel>
          </SettingsCard.Submit>
        </Suspense>
      </SettingsCard.Actions>
    </SettingsCard.Form>
  </SettingsCard.Root>
);
