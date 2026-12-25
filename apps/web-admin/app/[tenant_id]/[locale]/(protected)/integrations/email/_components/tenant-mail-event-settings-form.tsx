import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { StatusChip } from "@publira/ui-components/badge";
import type { BadgeTone } from "@publira/ui-components/badge";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import * as Identifier from "@publira/ui-components/identifier";
import * as ProviderChoice from "@publira/ui-components/provider-choice";
import * as ProviderCredential from "@publira/ui-components/provider-credential";
import * as ProviderEnabled from "@publira/ui-components/provider-enabled";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import {
  ProviderSecretControls,
  ProviderSecretDescription,
} from "#components/provider-secret-controls";
import * as Reauthentication from "#components/reauthentication";
import {
  mailEventSettingsStatus,
  mailEventWebhookUrl,
} from "#lib/mail-event-settings-shared";
import type {
  MailEventProvider,
  MailEventSettingsStatus,
  TenantMailEventSettings,
} from "#lib/mail-event-settings-shared";

import { updateTenantMailEventSettingsAction } from "../_lib/actions";
import { MailEventWebhookUrlCopy } from "./mail-event-copy";

const ZERO = 0n;

const statusTone: Record<MailEventSettingsStatus, BadgeTone> = {
  disabled: "muted",
  incomplete: "warning",
  ready: "success",
  unset: "muted",
};

const MailEventStatusLabel = ({
  status,
}: {
  status: MailEventSettingsStatus;
}) => {
  switch (status) {
    case "disabled": {
      return <Message message="admin.settings.mail_events.status.disabled" />;
    }

    case "incomplete": {
      return <Message message="admin.settings.mail_events.status.incomplete" />;
    }

    case "ready": {
      return <Message message="admin.settings.mail_events.status.ready" />;
    }

    default: {
      return <Message message="admin.settings.mail_events.status.unset" />;
    }
  }
};

/** What becomes of a report in each state. */
const MailEventStatusDescription = ({
  status,
}: {
  status: MailEventSettingsStatus;
}) => {
  switch (status) {
    case "disabled": {
      return (
        <Message message="admin.settings.mail_events.status.disabled_description" />
      );
    }

    case "incomplete": {
      return (
        <Message message="admin.settings.mail_events.status.incomplete_description" />
      );
    }

    case "ready": {
      return (
        <Message message="admin.settings.mail_events.status.ready_description" />
      );
    }

    default: {
      return (
        <Message message="admin.settings.mail_events.status.unset_description" />
      );
    }
  }
};

/**
 * A credential's name in the console's own catalogs. A field no catalog names
 * shows the name the provider declares it under.
 */
const MailEventCredentialName = ({
  field,
  provider,
}: {
  field: string;
  provider: string;
}) => {
  switch (`${provider}.${field}`) {
    case "mailgun.webhook_signing_key": {
      return (
        <Message message="admin.settings.mail_events.fields.mailgun.webhook_signing_key" />
      );
    }

    case "sendgrid.verification_key": {
      return (
        <Message message="admin.settings.mail_events.fields.sendgrid.verification_key" />
      );
    }

    case "ses.webhook_token": {
      return (
        <Message message="admin.settings.mail_events.fields.ses.webhook_token" />
      );
    }

    case "ses.topic_arn": {
      return (
        <Message message="admin.settings.mail_events.fields.ses.topic_arn" />
      );
    }

    default: {
      return field;
    }
  }
};

/** Where a credential comes from: the provider's dashboard, or the tenant. */
const MailEventCredentialSource = ({
  field,
  provider,
}: {
  field: string;
  provider: string;
}) => {
  switch (`${provider}.${field}`) {
    case "mailgun.webhook_signing_key": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.mail_events.field_sources.mailgun.webhook_signing_key" />
          </Suspense>
        </Field.Description>
      );
    }

    case "sendgrid.verification_key": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.mail_events.field_sources.sendgrid.verification_key" />
          </Suspense>
        </Field.Description>
      );
    }

    case "ses.webhook_token": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.mail_events.field_sources.ses.webhook_token" />
          </Suspense>
        </Field.Description>
      );
    }

    case "ses.topic_arn": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.mail_events.field_sources.ses.topic_arn" />
          </Suspense>
        </Field.Description>
      );
    }

    default: {
      return null;
    }
  }
};

/** How the provider is told to post its reports to the webhook URL. */
const MailEventWebhookNote = ({
  provider,
}: {
  provider: MailEventProvider;
}) => {
  switch (provider.id) {
    case "mailgun": {
      return (
        <Message message="admin.settings.mail_events.webhook_url_mailgun_description" />
      );
    }

    case "sendgrid": {
      return (
        <Message message="admin.settings.mail_events.webhook_url_sendgrid_description" />
      );
    }

    case "ses": {
      return (
        <Message message="admin.settings.mail_events.webhook_url_ses_description" />
      );
    }

    default: {
      return (
        <Message
          message="admin.settings.mail_events.webhook_url_description"
          values={{ provider: provider.displayName }}
        />
      );
    }
  }
};

interface MailEventSettingsFieldsProps {
  providers: MailEventProvider[];
  settings: TenantMailEventSettings;
  /** The storefront origin, when the tenant's domain is known. */
  webhookOrigin?: string;
}

/** Where the stored settings stand, and the fields that open on them. */
const MailEventSettingsFields = ({
  providers,
  settings,
  webhookOrigin,
}: MailEventSettingsFieldsProps) => {
  const status = mailEventSettingsStatus(settings);

  const initialProvider =
    providers.find((provider) => provider.id === settings.provider)?.id ??
    providers[0]?.id ??
    "";

  const credentialsProvider = settings.fields.some((field) => field.configured)
    ? settings.provider
    : "";

  const credentialsProviderName =
    providers.find((provider) => provider.id === credentialsProvider)
      ?.displayName ?? credentialsProvider;

  const stateOf = (provider: string, field: string) =>
    provider === settings.provider
      ? settings.fields.find((state) => state.name === field)
      : undefined;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <StatusChip status={statusTone[status]}>
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <MailEventStatusLabel status={status} />
          </Suspense>
        </StatusChip>
        <p className="text-sm text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <MailEventStatusDescription status={status} />
          </Suspense>
        </p>
      </div>

      {/* Every save that changes something moves the revision; keying on it
          remounts the fields on what the API stored, behind the new hints. */}
      <ActionForm.Fieldset
        className="grid gap-5"
        key={String(settings.revision)}
      >
        <ProviderChoice.Root
          credentialsProvider={credentialsProvider}
          initialProvider={initialProvider}
        >
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.settings.mail_events.provider" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <ProviderChoice.Select providers={providers} />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                  <Message message="admin.settings.mail_events.provider_description" />
                </Suspense>
              </Field.Description>
              <ProviderChoice.ChangeNotice>
                <FormMessage variant="warning">
                  <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                    <Message
                      message="admin.settings.mail_events.provider_change_warning"
                      values={{ provider: credentialsProviderName }}
                    />
                  </Suspense>
                </FormMessage>
              </ProviderChoice.ChangeNotice>
            </Field.Content>
          </Field.Root>

          <ProviderEnabled.Root initialEnabled={settings.enabled}>
            <Field.Root>
              <Field.Label>
                <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                  <Message message="admin.settings.mail_events.enabled" />
                </Suspense>
              </Field.Label>
              <Field.Content>
                <ProviderEnabled.Checkbox>
                  <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                    <Message message="admin.settings.mail_events.enabled_checkbox" />
                  </Suspense>
                </ProviderEnabled.Checkbox>
                <Field.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                    <Message message="admin.settings.mail_events.enabled_description" />
                  </Suspense>
                </Field.Description>
              </Field.Content>
            </Field.Root>

            {providers.map((provider) => (
              <ProviderChoice.Panel key={provider.id} provider={provider.id}>
                {provider.fields.map((field) => {
                  const state = stateOf(provider.id, field.name);

                  return (
                    <ProviderCredential.Root
                      configured={Boolean(state?.configured)}
                      hint={state?.hint ?? ""}
                      key={field.name}
                      name={field.name}
                      required={field.required}
                    >
                      <Field.Root>
                        <ProviderCredential.Label>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-32" />}
                          >
                            <MailEventCredentialName
                              field={field.name}
                              provider={provider.id}
                            />
                          </Suspense>
                        </ProviderCredential.Label>
                        <Field.Content>
                          {field.secret ? (
                            <ProviderSecretControls
                              configured={Boolean(state?.configured)}
                              required={field.required}
                            />
                          ) : (
                            <ProviderCredential.TextInput />
                          )}
                          <ActionForm.FieldError
                            name={`credential_${field.name}`}
                          />
                        </Field.Content>
                        <MailEventCredentialSource
                          field={field.name}
                          provider={provider.id}
                        />
                        {field.secret ? <ProviderSecretDescription /> : null}
                      </Field.Root>
                    </ProviderCredential.Root>
                  );
                })}
              </ProviderChoice.Panel>
            ))}
          </ProviderEnabled.Root>

          {/* The URL is shown before the settings are ready: SendGrid's
              verification key, the field that makes them ready, only exists
              once the URL is registered there. */}
          {webhookOrigin
            ? providers.map((provider) => {
                const webhookUrl = mailEventWebhookUrl(webhookOrigin, provider);

                return (
                  <ProviderChoice.Panel
                    key={provider.id}
                    provider={provider.id}
                  >
                    <Field.Root>
                      <Field.Label>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-24" />}
                        >
                          <Message message="admin.settings.mail_events.webhook_url" />
                        </Suspense>
                      </Field.Label>
                      <Field.Content>
                        <Identifier.Root>
                          <Identifier.Value>{webhookUrl}</Identifier.Value>
                          <MailEventWebhookUrlCopy value={webhookUrl} />
                        </Identifier.Root>
                        <Field.Description>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-3/4" />}
                          >
                            <MailEventWebhookNote provider={provider} />
                          </Suspense>
                        </Field.Description>
                      </Field.Content>
                    </Field.Root>
                  </ProviderChoice.Panel>
                );
              })
            : null}
        </ProviderChoice.Root>
      </ActionForm.Fieldset>
    </>
  );
};

interface TenantMailEventSettingsFormProps {
  /** The saved settings, absent when they or the providers could not be read. */
  initialSettings?: TenantMailEventSettings;
  loadErrorMessage?: string;
  providers: MailEventProvider[];
  /**
   * Whether the tenant's mail goes out through the platform's relay, whose
   * reports these settings have no part in.
   */
  sendsThroughPlatform: boolean;
  tenantId: string;
  /** The storefront origin, when the tenant's domain is known. */
  webhookOrigin?: string;
}

export const TenantMailEventSettingsForm = ({
  initialSettings,
  loadErrorMessage,
  providers,
  sendsThroughPlatform,
  tenantId,
  webhookOrigin,
}: TenantMailEventSettingsFormProps) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="admin.settings.mail_events.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.mail_events.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <ActionForm.Root
      action={updateTenantMailEventSettingsAction}
      className="grid gap-5 sm:max-w-3xl"
    >
      <Reauthentication.Request />
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input
        name="revision"
        type="hidden"
        value={String(initialSettings?.revision ?? ZERO)}
      />

      {sendsThroughPlatform ? (
        <FormMessage variant="info">
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.mail_events.own_smtp_only" />
          </Suspense>
        </FormMessage>
      ) : null}

      {initialSettings ? (
        <MailEventSettingsFields
          providers={providers}
          settings={initialSettings}
          webhookOrigin={webhookOrigin}
        />
      ) : null}

      {loadErrorMessage ? (
        <FormMessage variant="destructive">{loadErrorMessage}</FormMessage>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ActionForm.Submit disabled={initialSettings === undefined}>
            <ActionForm.Idle>
              <Message message="admin.settings.save" />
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
