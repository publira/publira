import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import type { TenantConsoleSignInSettings } from "#lib/tenant-console-sign-in-settings";

import {
  saveConsoleGoogleClientAction,
  saveConsoleMicrosoftClientAction,
} from "../_lib/console-client-actions";

/*
 * The fields are keyed by the revision: a save refreshes the settings, and the
 * new revision remounts them instead of changing a mounted field's default.
 */

export const ConsoleGoogleClientForm = ({
  settings,
  tenantId,
}: {
  settings: TenantConsoleSignInSettings;
  tenantId: string;
}) => (
  <ActionForm.Root
    action={saveConsoleGoogleClientAction}
    className="grid gap-5"
  >
    <Reauthentication.Request />
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="revision" type="hidden" value={String(settings.revision)} />
    <Field.Root key={settings.revision}>
      <Field.Label required>
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <Message message="admin.settings.console_sign_in.google_client_id" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <Input
          autoComplete="off"
          defaultValue={settings.googleClientId}
          name="client_id"
          placeholder="123456789012-abc123.apps.googleusercontent.com"
          required
          spellCheck={false}
          type="text"
        />
        <ActionForm.FieldError name="client_id" />
      </Field.Content>
      <Field.Description>
        <Suspense fallback={<SkeletonLine className="h-3 w-64" />}>
          <Message message="admin.settings.console_sign_in.google_client_id_description" />
        </Suspense>
      </Field.Description>
    </Field.Root>
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-20" />}>
        <ActionForm.Submit>
          <Message message="admin.settings.console_sign_in.submit" />
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);

export const ConsoleMicrosoftClientForm = ({
  settings,
  tenantId,
}: {
  settings: TenantConsoleSignInSettings;
  tenantId: string;
}) => (
  <ActionForm.Root
    action={saveConsoleMicrosoftClientAction}
    className="grid gap-5"
  >
    <Reauthentication.Request />
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="revision" type="hidden" value={String(settings.revision)} />
    <Field.Root key={`client-${settings.revision}`}>
      <Field.Label required>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="admin.settings.sign_in.microsoft.client_id" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <Input
          autoComplete="off"
          defaultValue={settings.microsoftClientId}
          name="client_id"
          placeholder="11111111-2222-3333-4444-555555555555"
          required
          spellCheck={false}
          type="text"
        />
        <ActionForm.FieldError name="client_id" />
      </Field.Content>
      <Field.Description>
        <Suspense fallback={<SkeletonLine className="h-3 w-64" />}>
          <Message message="admin.settings.console_sign_in.microsoft_client_id_description" />
        </Suspense>
      </Field.Description>
    </Field.Root>
    <Field.Root key={`directory-${settings.revision}`}>
      <Field.Label required>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="admin.settings.console_sign_in.directory_id" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <Input
          autoComplete="off"
          defaultValue={settings.microsoftDirectoryId}
          name="directory_id"
          placeholder="66666666-7777-8888-9999-000000000000"
          required
          spellCheck={false}
          type="text"
        />
        <ActionForm.FieldError name="directory_id" />
      </Field.Content>
      <Field.Description>
        <Suspense fallback={<SkeletonLine className="h-3 w-64" />}>
          <Message message="admin.settings.console_sign_in.directory_id_description" />
        </Suspense>
      </Field.Description>
    </Field.Root>
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-20" />}>
        <ActionForm.Submit>
          <Message message="admin.settings.console_sign_in.submit" />
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);
