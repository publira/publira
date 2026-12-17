"use client";

import { Checkbox } from "@publira/ui-components/checkbox";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { RadioGroup } from "@publira/ui-components/radio-group";
import { useCallback, useState } from "react";

import { ClientMessage } from "#components/client-message";
import { isStorageBackend } from "#lib/storage-settings-shared";
import type { PlatformStorageSettings } from "#lib/storage-settings-shared";

import type { PlatformStorageTestState } from "../_lib/actions";
import { StorageConnectionTest } from "./storage-connection-test";
import { StorageCredentialFields } from "./storage-credential-fields";
import { StorageGcsCredentialFields } from "./storage-gcs-credential-fields";

const backendItems = [
  {
    description: (
      <ClientMessage message="platform.storage.form.backend_s3_description" />
    ),
    label: <ClientMessage message="platform.storage.form.backend_s3" />,
    value: "s3",
  },
  {
    description: (
      <ClientMessage message="platform.storage.form.backend_gcs_description" />
    ),
    // A product name reads the same in every language, so it is not catalog
    // copy.
    label: "Google Cloud Storage",
    value: "gcs",
  },
] as const;

interface StorageBackendFieldsProps {
  disabled: boolean;
  settings: PlatformStorageSettings;
  testAction: (
    prevState: PlatformStorageTestState,
    formData: FormData
  ) => Promise<PlatformStorageTestState>;
}

/**
 * The store the bucket is on, and what reaching it takes. Cloud Storage has no
 * region, endpoint, path style, or access key, so choosing it takes those
 * fields off the form and offers a Google credential instead.
 *
 * The form remounts this whenever the settings' revision changes, so a save
 * shows the store it saved.
 */
export const StorageBackendFields = ({
  disabled,
  settings,
  testAction,
}: StorageBackendFieldsProps) => {
  const [backend, setBackend] = useState(() => settings.backend);

  const handleBackendChange = useCallback((value: string) => {
    if (isStorageBackend(value)) {
      setBackend(value);
    }
  }, []);

  return (
    <>
      <fieldset className="grid gap-4">
        <legend className="mb-2 text-sm font-medium text-foreground">
          <ClientMessage message="platform.storage.form.backend_legend" />
        </legend>
        <RadioGroup
          disabled={disabled}
          items={backendItems}
          name="backend"
          onValueChange={handleBackendChange}
          value={backend}
        />
      </fieldset>

      <Field.Root>
        <Field.Label required>
          <ClientMessage message="platform.storage.form.bucket" />
        </Field.Label>
        <Field.Content>
          <Input
            autoComplete="off"
            defaultValue={settings.bucket}
            disabled={disabled}
            name="bucket"
            placeholder="publira-media"
            required
            spellCheck={false}
            type="text"
          />
        </Field.Content>
        <Field.Description>
          <ClientMessage message="platform.storage.form.bucket_help" />
        </Field.Description>
      </Field.Root>

      {backend === "s3" ? (
        <Field.Root>
          <Field.Label required>
            <ClientMessage message="platform.storage.form.region" />
          </Field.Label>
          <Field.Content>
            <Input
              autoComplete="off"
              defaultValue={settings.region}
              disabled={disabled}
              name="region"
              placeholder="us-east-1"
              required
              spellCheck={false}
              type="text"
            />
          </Field.Content>
          <Field.Description>
            <ClientMessage message="platform.storage.form.region_help" />
          </Field.Description>
        </Field.Root>
      ) : null}

      <Field.Root>
        <Field.Label>
          <ClientMessage message="platform.storage.form.public_base_url" />
        </Field.Label>
        <Field.Content>
          <Input
            autoComplete="off"
            defaultValue={settings.publicBaseUrl}
            disabled={disabled}
            name="public_base_url"
            placeholder="https://media.example.com"
            spellCheck={false}
            type="url"
          />
        </Field.Content>
        <Field.Description>
          <ClientMessage message="platform.storage.form.public_base_url_help" />
        </Field.Description>
      </Field.Root>

      {backend === "s3" ? (
        <>
          <fieldset className="grid gap-4">
            <legend className="mb-1 text-sm font-medium text-foreground">
              <ClientMessage message="platform.storage.form.advanced_legend" />
            </legend>
            <p className="text-xs text-muted-foreground">
              <ClientMessage message="platform.storage.form.advanced_help" />
            </p>

            <Field.Root>
              <Field.Label>
                <ClientMessage message="platform.storage.form.endpoint" />
              </Field.Label>
              <Field.Content>
                <Input
                  autoComplete="off"
                  defaultValue={settings.endpoint}
                  disabled={disabled}
                  name="endpoint"
                  placeholder="https://s3.example.com"
                  spellCheck={false}
                  type="url"
                />
              </Field.Content>
              <Field.Description>
                <ClientMessage message="platform.storage.form.endpoint_help" />
              </Field.Description>
            </Field.Root>

            <Field.Root>
              <div className="flex items-center gap-2">
                <Checkbox
                  defaultChecked={settings.forcePathStyle}
                  disabled={disabled}
                  name="force_path_style"
                />
                <Field.Label>
                  <ClientMessage message="platform.storage.form.force_path_style" />
                </Field.Label>
              </div>
              <Field.Description>
                <ClientMessage message="platform.storage.form.force_path_style_help" />
              </Field.Description>
            </Field.Root>
          </fieldset>

          <StorageCredentialFields settings={settings} />
        </>
      ) : (
        <StorageGcsCredentialFields settings={settings} />
      )}

      {/* A result describes the store it was run against, so choosing the
          other store clears it. */}
      <StorageConnectionTest action={testAction} key={backend} />
    </>
  );
};
