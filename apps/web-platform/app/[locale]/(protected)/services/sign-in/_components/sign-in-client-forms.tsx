import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import type { PlatformSignInSettings } from "#lib/sign-in-settings";

import {
  saveGoogleClientAction,
  saveMicrosoftClientAction,
} from "../_lib/actions";

/*
 * The fields are keyed by the revision: a save refreshes the settings, and the
 * new revision remounts them instead of changing a mounted field's default.
 */

export const GoogleClientForm = ({
  settings,
}: {
  settings: PlatformSignInSettings;
}) => (
  <ActionForm.Root
    action={saveGoogleClientAction}
    className="grid gap-5 sm:max-w-3xl"
  >
    <Reauthentication.Request />
    <input name="revision" type="hidden" value={String(settings.revision)} />
    <Field.Root key={settings.revision}>
      <Field.Label required>
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <Message message="platform.sign_in.google.client_id" />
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
          <Message message="platform.sign_in.google.client_id_description" />
        </Suspense>
      </Field.Description>
    </Field.Root>
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-20" />}>
        <ActionForm.Submit>
          <Message message="platform.common.save" />
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);

export const MicrosoftClientForm = ({
  settings,
}: {
  settings: PlatformSignInSettings;
}) => (
  <ActionForm.Root
    action={saveMicrosoftClientAction}
    className="grid gap-5 sm:max-w-3xl"
  >
    <Reauthentication.Request />
    <input name="revision" type="hidden" value={String(settings.revision)} />
    <Field.Root key={`client-${settings.revision}`}>
      <Field.Label required>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="platform.sign_in.microsoft.client_id" />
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
          <Message message="platform.sign_in.microsoft.client_id_description" />
        </Suspense>
      </Field.Description>
    </Field.Root>
    <Field.Root key={`directory-${settings.revision}`}>
      <Field.Label required>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="platform.sign_in.microsoft.directory_id" />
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
          <Message message="platform.sign_in.microsoft.directory_id_description" />
        </Suspense>
      </Field.Description>
    </Field.Root>
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-20" />}>
        <ActionForm.Submit>
          <Message message="platform.common.save" />
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);
