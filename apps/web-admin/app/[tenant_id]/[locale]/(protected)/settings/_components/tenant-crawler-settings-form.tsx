import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import type { TenantCrawlerSettings } from "#lib/tenant-crawler-settings";
import type { KnownCrawler } from "#lib/tenant-crawler-settings-shared";

import { updateTenantCrawlerSettingsAction } from "../_lib/crawler-settings-actions";
import * as SettingsCard from "./settings-card";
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
  const stored = initialSettings
    ? { ...initialSettings, revision: String(initialSettings.revision) }
    : undefined;

  return (
    <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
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
      <SettingsCard.Form action={updateTenantCrawlerSettingsAction}>
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input
          name="revision"
          type="hidden"
          value={String(initialSettings?.revision ?? ZERO)}
        />

        <SettingsCard.Fieldset>
          <StoredFields stored={stored}>
            <TenantCrawlerSettingsFields
              initialSettings={initialSettings}
              knownCrawlers={knownCrawlers}
            />
          </StoredFields>
        </SettingsCard.Fieldset>

        <SettingsCard.Notices>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.settings.crawlers.load_error_hint" />
          </Suspense>
        </SettingsCard.Notices>

        <SettingsCard.Actions>
          <Suspense fallback={<SkeletonButton className="w-56" />}>
            <SettingsCard.Submit>
              <SettingsCard.SubmitLabel>
                <Message message="admin.settings.crawlers.submit" />
              </SettingsCard.SubmitLabel>
            </SettingsCard.Submit>
          </Suspense>
        </SettingsCard.Actions>
      </SettingsCard.Form>
    </SettingsCard.Root>
  );
};
