"use client";

import { Button } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { RadioGroup } from "@publira/ui-components/radio-group";
import {
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import { useCallback, useState } from "react";

import { ClientMessage } from "#components/client-message";
import { gcsCredentialMode } from "#lib/storage-settings-shared";
import type {
  GcsCredentialMode,
  PlatformStorageSettings,
} from "#lib/storage-settings-shared";

const credentialModeItems = [
  {
    description: (
      <ClientMessage message="platform.storage.credentials.gcs_ambient_description" />
    ),
    label: <ClientMessage message="platform.storage.credentials.gcs_ambient" />,
    value: "ambient",
  },
  {
    description: (
      <ClientMessage message="platform.storage.credentials.service_account_key_description" />
    ),
    label: (
      <ClientMessage message="platform.storage.credentials.service_account_key" />
    ),
    value: "service_account_key",
  },
] as const;

const isCredentialMode = (value: string): value is GcsCredentialMode =>
  value === "ambient" || value === "service_account_key";

interface StorageGcsCredentialFieldsProps {
  /** Called on every edit to the credential the connection test sends. */
  onCredentialChange: () => void;
  settings: Pick<PlatformStorageSettings, "hasServiceAccountKey">;
}

/**
 * The credential half of the form for a Cloud Storage bucket. A saved service
 * account key never reaches the browser: the screen says only that one is
 * saved, and replacing it takes a new key file. Choosing each server's own
 * credential removes the saved key on save.
 *
 * The form remounts this whenever the settings' revision changes, so a save
 * puts a newly stored key back behind "Replace key".
 */
export const StorageGcsCredentialFields = ({
  onCredentialChange,
  settings,
}: StorageGcsCredentialFieldsProps) => {
  const hasStoredKey = settings.hasServiceAccountKey;

  const [mode, setMode] = useState(() => gcsCredentialMode(settings));
  const [isReplacing, setIsReplacing] = useState(!hasStoredKey);

  const handleModeChange = useCallback(
    (value: string) => {
      if (isCredentialMode(value)) {
        setMode(value);
        onCredentialChange();
      }
    },
    [onCredentialChange]
  );

  const handleStartReplace = useCallback(() => {
    setIsReplacing(true);
    onCredentialChange();
  }, [onCredentialChange]);

  const handleKeepStored = useCallback(() => {
    setIsReplacing(false);
    onCredentialChange();
  }, [onCredentialChange]);

  const keepsStoredKey = hasStoredKey && !isReplacing;

  return (
    <fieldset className="grid gap-4">
      <legend className="mb-2 text-sm font-medium text-foreground">
        <ClientMessage message="platform.storage.credentials.legend" />
      </legend>
      <RadioGroup
        items={credentialModeItems}
        name="credential_mode"
        onValueChange={handleModeChange}
        value={mode}
      />

      {mode === "service_account_key" ? (
        <>
          <Field.Root>
            <Field.Label required={!keepsStoredKey}>
              <ClientMessage message="platform.storage.credentials.service_account_key_file" />
            </Field.Label>
            <Field.Content>
              {keepsStoredKey ? (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-sm text-foreground">
                    <ClientMessage message="platform.storage.credentials.secret_stored" />
                  </p>
                  <Button
                    onClick={handleStartReplace}
                    type="button"
                    variant="outline"
                  >
                    <ClientMessage message="platform.storage.credentials.replace_service_account_key" />
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <Input
                    accept="application/json,.json"
                    name="service_account_key"
                    onChange={onCredentialChange}
                    required
                    type="file"
                  />
                  {hasStoredKey ? (
                    <Button
                      onClick={handleKeepStored}
                      type="button"
                      variant="outline"
                    >
                      <ClientMessage message="platform.storage.credentials.keep_service_account_key" />
                    </Button>
                  ) : null}
                </div>
              )}
            </Field.Content>
            <Field.Description>
              {keepsStoredKey ? (
                <ClientMessage message="platform.storage.credentials.service_account_key_stored_help" />
              ) : (
                <ClientMessage message="platform.storage.credentials.service_account_key_help" />
              )}
            </Field.Description>
          </Field.Root>

          <input
            name="service_account_key_update_mode"
            type="hidden"
            value={String(
              keepsStoredKey
                ? SECRET_UPDATE_MODE_UNCHANGED
                : SECRET_UPDATE_MODE_REPLACE
            )}
          />
        </>
      ) : null}
    </fieldset>
  );
};
