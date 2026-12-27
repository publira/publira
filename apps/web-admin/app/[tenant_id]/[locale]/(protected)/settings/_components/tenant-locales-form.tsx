import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import type { TenantLocales } from "#lib/tenant-locales";

import { updateTenantLocalesAction } from "../_lib/locales-actions";
import { DefaultLocaleSavedRefresh } from "./default-locale-saved-refresh";
import * as SettingsCard from "./settings-card";
import { TenantLocalesFields } from "./tenant-locales-fields";

interface TenantLocalesFormProps {
  canEdit: boolean;
  /** The saved values, absent when the settings read failed. */
  initialLocales?: TenantLocales;
  loadErrorMessage?: string;
  tenantId: string;
}

export const TenantLocalesForm = ({
  canEdit,
  initialLocales,
  loadErrorMessage,
  tenantId,
}: TenantLocalesFormProps) => (
  <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="admin.settings.locales.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.locales.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <SettingsCard.Form action={updateTenantLocalesAction}>
      <DefaultLocaleSavedRefresh />
      <input name="tenant_id" type="hidden" value={tenantId} />

      <SettingsCard.Fieldset>
        <StoredFields stored={initialLocales}>
          <TenantLocalesFields
            initialDefaultLocale={initialLocales?.defaultLocale}
            initialSupportedLocales={initialLocales?.supportedLocales}
          />
        </StoredFields>
      </SettingsCard.Fieldset>

      <SettingsCard.Notices>
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="admin.settings.locales.load_error_hint" />
        </Suspense>
      </SettingsCard.Notices>

      <SettingsCard.Actions>
        <Suspense fallback={<SkeletonButton className="w-48" />}>
          <SettingsCard.Submit>
            <SettingsCard.SubmitLabel>
              <Message message="admin.settings.locales.submit" />
            </SettingsCard.SubmitLabel>
          </SettingsCard.Submit>
        </Suspense>
      </SettingsCard.Actions>
    </SettingsCard.Form>
  </SettingsCard.Root>
);
