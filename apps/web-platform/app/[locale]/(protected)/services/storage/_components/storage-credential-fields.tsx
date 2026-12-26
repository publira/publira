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
import { storageCredentialMode } from "#lib/storage-settings-shared";
import type {
  PlatformStorageSettings,
  StorageCredentialMode,
} from "#lib/storage-settings-shared";

const credentialModeItems = [
  {
    description: (
      <ClientMessage message="platform.storage.credentials.ambient_description" />
    ),
    label: <ClientMessage message="platform.storage.credentials.ambient" />,
    value: "ambient",
  },
  {
    description: (
      <ClientMessage message="platform.storage.credentials.access_key_description" />
    ),
    label: <ClientMessage message="platform.storage.credentials.access_key" />,
    value: "access_key",
  },
] as const;

const isCredentialMode = (value: string): value is StorageCredentialMode =>
  value === "access_key" || value === "ambient";

/**
 * What the secret box says. Replacing a stored key says why the box cannot be
 * left empty to keep the stored secret, as other stored secrets can: the
 * server keeps one only beside the access key ID it was saved with.
 */
const secretHelp = (hasStored: boolean, keepsStored: boolean) => {
  if (keepsStored) {
    return (
      <ClientMessage message="platform.storage.credentials.secret_stored_help" />
    );
  }

  return hasStored ? (
    <ClientMessage message="platform.storage.credentials.secret_replace_help" />
  ) : (
    <ClientMessage message="platform.storage.credentials.secret_help" />
  );
};

interface StorageCredentialFieldsProps {
  /** Called on every edit to the credential the connection test sends. */
  onCredentialChange: () => void;
  settings: Pick<PlatformStorageSettings, "accessKeyId" | "hasSecretAccessKey">;
}

/**
 * The credential half of the storage form. A saved access key is shown by its
 * id alone; the secret that goes with it never reaches the browser, and the
 * two are replaced together because the server refuses to pair a kept secret
 * with a different id.
 *
 * The form remounts this whenever the settings' revision changes, so a save
 * puts a newly stored key back behind "Replace access key".
 */
export const StorageCredentialFields = ({
  onCredentialChange,
  settings,
}: StorageCredentialFieldsProps) => {
  const hasStoredKey = Boolean(
    settings.accessKeyId && settings.hasSecretAccessKey
  );

  const [mode, setMode] = useState(() => storageCredentialMode(settings));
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

      {mode === "access_key" ? (
        <>
          <Field.Root>
            <Field.Label required>
              <ClientMessage message="platform.storage.credentials.access_key_id" />
            </Field.Label>
            <Field.Content>
              <Input
                autoComplete="off"
                defaultValue={settings.accessKeyId}
                key={keepsStoredKey ? "stored" : "editable"}
                name="access_key_id"
                onChange={onCredentialChange}
                readOnly={keepsStoredKey}
                required
                spellCheck={false}
                type="text"
              />
            </Field.Content>
          </Field.Root>

          <Field.Root>
            <Field.Label required={!keepsStoredKey}>
              <ClientMessage message="platform.storage.credentials.secret_access_key" />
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
                    <ClientMessage message="platform.storage.credentials.replace" />
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <Input
                    autoComplete="new-password"
                    name="secret_access_key"
                    onChange={onCredentialChange}
                    required
                    spellCheck={false}
                    type="password"
                  />
                  {hasStoredKey ? (
                    <Button
                      onClick={handleKeepStored}
                      type="button"
                      variant="outline"
                    >
                      <ClientMessage message="platform.storage.credentials.keep" />
                    </Button>
                  ) : null}
                </div>
              )}
            </Field.Content>
            <Field.Description>
              {secretHelp(hasStoredKey, keepsStoredKey)}
            </Field.Description>
          </Field.Root>

          <input
            name="secret_access_key_update_mode"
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
