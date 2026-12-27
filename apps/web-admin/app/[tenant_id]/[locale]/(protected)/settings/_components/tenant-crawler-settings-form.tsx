import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import type { TenantCrawlerSettings } from "#lib/tenant-crawler-settings";
import type { KnownCrawler } from "#lib/tenant-crawler-settings-shared";

import { updateTenantCrawlerSettingsAction } from "../_lib/crawler-settings-actions";
import { TenantCrawlerSettingsFields } from "./tenant-crawler-settings-fields";

const ZERO = 0n;

interface TenantCrawlerSettingsFormProps {
  canEdit: boolean;
  /** The saved setting, absent when the read failed. */
  initialSettings?: TenantCrawlerSettings;
  /** Every crawler the setting may name, absent when the read failed. */
  knownCrawlers?: readonly KnownCrawler[];
  loadErrorMessage?: string;
  tenantId: string;
}

export const TenantCrawlerSettingsForm = ({
  canEdit,
  initialSettings,
  knownCrawlers,
  loadErrorMessage,
  tenantId,
}: TenantCrawlerSettingsFormProps) => {
  // A save replaces both lists, so without the saved ones it would empty the
  // tenant's exclusions; editing stays closed until the read succeeds.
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
              <Message message="admin.settings.crawlers.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.settings.crawlers.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <ActionForm.Root
        action={updateTenantCrawlerSettingsAction}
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
            <TenantCrawlerSettingsFields
              initialSettings={initialSettings}
              knownCrawlers={knownCrawlers}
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
                <Message message="admin.settings.crawlers.load_error_hint" />
              </Suspense>
            </span>
          </FormMessage>
        ) : null}

        <div className="mt-2 flex justify-end gap-2">
          <Suspense fallback={<SkeletonButton className="w-56" />}>
            <ActionForm.Submit disabled={fieldsDisabled}>
              <ActionForm.Idle>
                <Message message="admin.settings.crawlers.submit" />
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
