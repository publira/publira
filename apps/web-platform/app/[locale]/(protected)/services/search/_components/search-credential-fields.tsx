"use client";

import * as ActionForm from "@publira/ui-components/action-form";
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
import { searchCredentialMode } from "#lib/search-settings-shared";
import type {
  PlatformSearchSettings,
  SearchCredentialMode,
} from "#lib/search-settings-shared";

const credentialModeItems = [
  {
    description: (
      <ClientMessage message="platform.search.credentials.none_description" />
    ),
    label: <ClientMessage message="platform.search.credentials.none" />,
    value: "none",
  },
  {
    description: (
      <ClientMessage message="platform.search.credentials.basic_description" />
    ),
    label: <ClientMessage message="platform.search.credentials.basic" />,
    value: "basic",
  },
] as const;

const isCredentialMode = (value: string): value is SearchCredentialMode =>
  value === "basic" || value === "none";

/**
 * What the password box says. Replacing a stored credential says why the box
 * cannot be left empty to keep the stored password, as other stored secrets
 * can: the server keeps one only under the username it was saved with.
 */
const passwordHelp = (hasStored: boolean, keepsStored: boolean) => {
  if (keepsStored) {
    return (
      <ClientMessage message="platform.search.credentials.password_stored_help" />
    );
  }

  return hasStored ? (
    <ClientMessage message="platform.search.credentials.password_replace_help" />
  ) : (
    <ClientMessage message="platform.search.credentials.password_help" />
  );
};

interface SearchCredentialFieldsProps {
  disabled: boolean;
  /** Called on every edit to the credential the connection test sends. */
  onCredentialChange: () => void;
  settings: Pick<PlatformSearchSettings, "hasPassword" | "username">;
}

/**
 * The credential half of the search form. A saved credential is shown by its
 * username alone; the password that goes with it never reaches the browser,
 * and the two are replaced together because the server refuses to keep a
 * stored password under another username.
 *
 * The form remounts this whenever the settings' revision changes, so a save
 * puts a newly stored password back behind "Replace credentials".
 */
export const SearchCredentialFields = ({
  disabled,
  onCredentialChange,
  settings,
}: SearchCredentialFieldsProps) => {
  const hasStoredCredential = Boolean(
    settings.username && settings.hasPassword
  );

  const [mode, setMode] = useState(() => searchCredentialMode(settings));
  const [isReplacing, setIsReplacing] = useState(!hasStoredCredential);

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

  const keepsStoredCredential = hasStoredCredential && !isReplacing;

  return (
    <fieldset className="grid gap-4">
      <legend className="mb-2 text-sm font-medium text-foreground">
        <ClientMessage message="platform.search.credentials.legend" />
      </legend>
      <RadioGroup
        disabled={disabled}
        items={credentialModeItems}
        name="credential_mode"
        onValueChange={handleModeChange}
        value={mode}
      />

      {mode === "basic" ? (
        <>
          <Field.Root>
            <Field.Label required>
              <ClientMessage message="platform.search.credentials.username" />
            </Field.Label>
            <Field.Content>
              <Input
                autoComplete="off"
                defaultValue={settings.username}
                disabled={disabled}
                key={keepsStoredCredential ? "stored" : "editable"}
                name="username"
                onChange={onCredentialChange}
                readOnly={keepsStoredCredential}
                required
                spellCheck={false}
                type="text"
              />
            </Field.Content>
          </Field.Root>

          <Field.Root>
            <Field.Label required={!keepsStoredCredential}>
              <ClientMessage message="platform.search.credentials.password" />
            </Field.Label>
            <Field.Content>
              {keepsStoredCredential ? (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-sm text-foreground">
                    <ClientMessage message="platform.search.credentials.password_stored" />
                  </p>
                  <Button
                    disabled={disabled}
                    onClick={handleStartReplace}
                    type="button"
                    variant="outline"
                  >
                    <ClientMessage message="platform.search.credentials.replace" />
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <Input
                    autoComplete="new-password"
                    disabled={disabled}
                    name="password"
                    onChange={onCredentialChange}
                    required
                    spellCheck={false}
                    type="password"
                  />
                  {hasStoredCredential ? (
                    <Button
                      onClick={handleKeepStored}
                      type="button"
                      variant="outline"
                    >
                      <ClientMessage message="platform.search.credentials.keep" />
                    </Button>
                  ) : null}
                </div>
              )}
              <ActionForm.FieldError name="password" />
            </Field.Content>
            <Field.Description>
              {passwordHelp(hasStoredCredential, keepsStoredCredential)}
            </Field.Description>
          </Field.Root>

          <input
            name="password_update_mode"
            type="hidden"
            value={String(
              keepsStoredCredential
                ? SECRET_UPDATE_MODE_UNCHANGED
                : SECRET_UPDATE_MODE_REPLACE
            )}
          />
        </>
      ) : null}
    </fieldset>
  );
};
