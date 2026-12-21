import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import type { PlatformStorageSettings } from "#lib/storage-settings-shared";

import {
  testPlatformStorageConnectionAction,
  updatePlatformStorageSettingsAction,
} from "../_lib/actions";
import { StorageBackendFields } from "./storage-backend-fields";

const NO_REVISION = 0n;

interface StorageSettingsFormProps {
  loadErrorMessage?: string;
  settings: PlatformStorageSettings;
}

export const StorageSettingsForm = ({
  loadErrorMessage,
  settings,
}: StorageSettingsFormProps) => {
  const isUnconfigured = !loadErrorMessage && settings.revision === NO_REVISION;

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
              <Message message="platform.storage.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message message="platform.storage.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>

      {loadErrorMessage ? (
        <FormMessage className="sm:max-w-3xl" variant="destructive">
          {loadErrorMessage}
        </FormMessage>
      ) : null}
      {isUnconfigured ? (
        <FormMessage className="sm:max-w-3xl" variant="warning">
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="platform.storage.unconfigured" />
          </Suspense>
        </FormMessage>
      ) : null}

      <ActionForm.Root
        action={updatePlatformStorageSettingsAction}
        className="grid gap-5 sm:max-w-3xl"
      >
        <Reauthentication.Request />
        <input
          name="revision"
          type="hidden"
          value={String(settings.revision)}
        />

        {/* A save refreshes the settings; the new revision remounts the fields
            instead of changing a mounted field's default. */}
        <StorageBackendFields
          disabled={Boolean(loadErrorMessage)}
          key={settings.revision}
          settings={settings}
          testAction={testPlatformStorageConnectionAction}
        />

        <div className="flex justify-end">
          <Suspense fallback={<SkeletonButton className="w-20" />}>
            <ActionForm.Submit disabled={Boolean(loadErrorMessage)}>
              <Message message="platform.storage.save" />
            </ActionForm.Submit>
          </Suspense>
        </div>
      </ActionForm.Root>
    </ConsoleSection.Root>
  );
};
