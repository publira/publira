import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Textarea } from "@publira/ui-components/textarea";
import { Suspense } from "react";

import { Message } from "#components/message";
import { MAX_ANDROID_CERT_FINGERPRINTS } from "#lib/tenant-mobile-app-association";
import type { TenantMobileAppAssociation } from "#lib/tenant-mobile-app-association";

import { updateAppLinksAction } from "../_lib/actions";
import * as AppLinksPlatform from "./app-links-controls";

interface AppLinksFormProps {
  /** The stored identities, absent when the read failed. */
  association?: TenantMobileAppAssociation;
  loadErrorMessage?: string;
  tenantId: string;
}

/** The fields of both platforms, opening on the stored identities. */
const AppLinksFields = ({
  association: { android, ios },
}: {
  association: TenantMobileAppAssociation;
}) => (
  <ActionForm.Fieldset className="grid gap-5">
    {/* Keyed by what is stored, so a save the API normalized reseeds it. */}
    <AppLinksPlatform.Root
      initialEnabled={android !== undefined}
      key={`android:${JSON.stringify(android ?? null)}`}
    >
      <AppLinksPlatform.Legend>
        <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
          <Message message="admin.settings.app_links.android_legend" />
        </Suspense>
      </AppLinksPlatform.Legend>
      <AppLinksPlatform.Toggle name="android_enabled">
        <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
          <Message message="admin.settings.app_links.android_enabled" />
        </Suspense>
      </AppLinksPlatform.Toggle>
      <AppLinksPlatform.Fields>
        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
              <Message message="admin.settings.app_links.application_id" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Input
              autoCapitalize="off"
              autoComplete="off"
              defaultValue={android?.applicationId ?? ""}
              name="android_application_id"
              placeholder="com.example.reader"
              required
              spellCheck={false}
              type="text"
            />
            <ActionForm.FieldError name="android_application_id" />
          </Field.Content>
          <Field.Description>
            <Suspense fallback={<SkeletonLine className="h-3 w-72" />}>
              <Message message="admin.settings.app_links.application_id_description" />
            </Suspense>
          </Field.Description>
        </Field.Root>

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
              <Message message="admin.settings.app_links.fingerprints" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Textarea
              autoCapitalize="characters"
              autoComplete="off"
              className="tabular-nums"
              defaultValue={(android?.sha256CertFingerprints ?? []).join("\n")}
              name="android_fingerprints"
              required
              rows={5}
              spellCheck={false}
            />
            <ActionForm.FieldError name="android_fingerprints" />
          </Field.Content>
          <Field.Description>
            <Suspense fallback={<SkeletonLine className="h-3 w-full" />}>
              <Message
                message="admin.settings.app_links.fingerprints_description"
                values={{ max: MAX_ANDROID_CERT_FINGERPRINTS }}
              />
            </Suspense>
          </Field.Description>
        </Field.Root>
      </AppLinksPlatform.Fields>
    </AppLinksPlatform.Root>

    <AppLinksPlatform.Root
      initialEnabled={ios !== undefined}
      key={`ios:${JSON.stringify(ios ?? null)}`}
    >
      <AppLinksPlatform.Legend>
        <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
          <Message message="admin.settings.app_links.ios_legend" />
        </Suspense>
      </AppLinksPlatform.Legend>
      <AppLinksPlatform.Toggle name="ios_enabled">
        <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
          <Message message="admin.settings.app_links.ios_enabled" />
        </Suspense>
      </AppLinksPlatform.Toggle>
      <AppLinksPlatform.Fields>
        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
              <Message message="admin.settings.app_links.team_id" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Input
              autoCapitalize="characters"
              autoComplete="off"
              defaultValue={ios?.teamId ?? ""}
              maxLength={10}
              name="ios_team_id"
              placeholder="ABCDE12345"
              required
              spellCheck={false}
              type="text"
            />
            <ActionForm.FieldError name="ios_team_id" />
          </Field.Content>
          <Field.Description>
            <Suspense fallback={<SkeletonLine className="h-3 w-72" />}>
              <Message message="admin.settings.app_links.team_id_description" />
            </Suspense>
          </Field.Description>
        </Field.Root>

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.settings.app_links.bundle_identifier" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Input
              autoCapitalize="off"
              autoComplete="off"
              defaultValue={ios?.bundleIdentifier ?? ""}
              name="ios_bundle_identifier"
              placeholder="com.example.reader"
              required
              spellCheck={false}
              type="text"
            />
            <ActionForm.FieldError name="ios_bundle_identifier" />
          </Field.Content>
          <Field.Description>
            <Suspense fallback={<SkeletonLine className="h-3 w-72" />}>
              <Message message="admin.settings.app_links.bundle_identifier_description" />
            </Suspense>
          </Field.Description>
        </Field.Root>
      </AppLinksPlatform.Fields>
    </AppLinksPlatform.Root>
  </ActionForm.Fieldset>
);

export const AppLinksForm = ({
  association,
  loadErrorMessage,
  tenantId,
}: AppLinksFormProps) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.app_links.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>

    {loadErrorMessage ? (
      <FormMessage className="sm:max-w-3xl" variant="destructive">
        {loadErrorMessage}
      </FormMessage>
    ) : null}

    <ActionForm.Root
      action={updateAppLinksAction}
      className="grid gap-5 sm:max-w-3xl"
    >
      <input name="tenant_id" type="hidden" value={tenantId} />

      {association ? <AppLinksFields association={association} /> : null}

      <div className="flex justify-end">
        <Suspense fallback={<SkeletonButton className="w-36" />}>
          <ActionForm.Submit disabled={association === undefined}>
            <ActionForm.Idle>
              <Message message="admin.settings.app_links.submit" />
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
