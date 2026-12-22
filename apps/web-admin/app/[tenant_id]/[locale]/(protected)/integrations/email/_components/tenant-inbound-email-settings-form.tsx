import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { StatusChip } from "@publira/ui-components/badge";
import type { BadgeTone } from "@publira/ui-components/badge";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import * as Identifier from "@publira/ui-components/identifier";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import * as ProviderChoice from "#components/provider-choice";
import * as ProviderCredential from "#components/provider-credential";
import * as ProviderEnabled from "#components/provider-enabled";
import {
  ProviderSecretControls,
  ProviderSecretDescription,
} from "#components/provider-secret-controls";
import * as Reauthentication from "#components/reauthentication";
import {
  inboundEmailSettingsStatus,
  inboundEmailWebhookUrl,
  inboundReplyAddressPattern,
} from "#lib/inbound-email-settings-shared";
import type {
  InboundEmailProvider,
  InboundEmailSettingsStatus,
  TenantInboundEmailSettings,
} from "#lib/inbound-email-settings-shared";

import { updateTenantInboundEmailSettingsAction } from "../_lib/actions";
import {
  InboundEmailReplyAddressCopy,
  InboundEmailWebhookUrlCopy,
} from "./inbound-email-copy";

const statusTone: Record<InboundEmailSettingsStatus, BadgeTone> = {
  disabled: "muted",
  incomplete: "warning",
  ready: "success",
  unset: "muted",
};

const InboundEmailStatusLabel = ({
  status,
}: {
  status: InboundEmailSettingsStatus;
}) => {
  switch (status) {
    case "disabled": {
      return <Message message="admin.settings.inbound_email.status.disabled" />;
    }

    case "incomplete": {
      return (
        <Message message="admin.settings.inbound_email.status.incomplete" />
      );
    }

    case "ready": {
      return <Message message="admin.settings.inbound_email.status.ready" />;
    }

    default: {
      return <Message message="admin.settings.inbound_email.status.unset" />;
    }
  }
};

/**
 * Where readers' replies go in each state. Every state but ready says they go
 * to the staff member who answered, which is the default the section changes.
 */
const InboundEmailStatusDescription = ({
  status,
}: {
  status: InboundEmailSettingsStatus;
}) => {
  switch (status) {
    case "disabled": {
      return (
        <Message message="admin.settings.inbound_email.status.disabled_description" />
      );
    }

    case "incomplete": {
      return (
        <Message message="admin.settings.inbound_email.status.incomplete_description" />
      );
    }

    case "ready": {
      return (
        <Message message="admin.settings.inbound_email.status.ready_description" />
      );
    }

    default: {
      return (
        <Message message="admin.settings.inbound_email.status.unset_description" />
      );
    }
  }
};

/**
 * A credential's name in the console's own catalogs. A field no catalog names
 * yet shows the name the provider declares it under.
 */
const InboundEmailCredentialName = ({
  field,
  provider,
}: {
  field: string;
  provider: string;
}) => {
  switch (`${provider}.${field}`) {
    case "sendgrid.webhook_token": {
      return (
        <Message message="admin.settings.inbound_email.fields.sendgrid.webhook_token" />
      );
    }

    case "resend.api_key": {
      return (
        <Message message="admin.settings.inbound_email.fields.resend.api_key" />
      );
    }

    case "resend.webhook_secret": {
      return (
        <Message message="admin.settings.inbound_email.fields.resend.webhook_secret" />
      );
    }

    case "mailgun.webhook_signing_key": {
      return (
        <Message message="admin.settings.inbound_email.fields.mailgun.webhook_signing_key" />
      );
    }

    case "mime.webhook_token": {
      return (
        <Message message="admin.settings.inbound_email.fields.mime.webhook_token" />
      );
    }

    case "ses.webhook_token": {
      return (
        <Message message="admin.settings.inbound_email.fields.ses.webhook_token" />
      );
    }

    case "ses.topic_arn": {
      return (
        <Message message="admin.settings.inbound_email.fields.ses.topic_arn" />
      );
    }

    case "ses.access_key_id": {
      return (
        <Message message="admin.settings.inbound_email.fields.ses.access_key_id" />
      );
    }

    case "ses.secret_access_key": {
      return (
        <Message message="admin.settings.inbound_email.fields.ses.secret_access_key" />
      );
    }

    case "ses.region": {
      return (
        <Message message="admin.settings.inbound_email.fields.ses.region" />
      );
    }

    case "ses.bucket": {
      return (
        <Message message="admin.settings.inbound_email.fields.ses.bucket" />
      );
    }

    default: {
      return field;
    }
  }
};

/** Where a credential comes from: the provider's dashboard, or the tenant. */
const InboundEmailCredentialSource = ({
  field,
  provider,
}: {
  field: string;
  provider: string;
}) => {
  switch (`${provider}.${field}`) {
    case "sendgrid.webhook_token": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.field_sources.sendgrid.webhook_token" />
          </Suspense>
        </Field.Description>
      );
    }

    case "resend.api_key": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.field_sources.resend.api_key" />
          </Suspense>
        </Field.Description>
      );
    }

    case "resend.webhook_secret": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.field_sources.resend.webhook_secret" />
          </Suspense>
        </Field.Description>
      );
    }

    case "mailgun.webhook_signing_key": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.field_sources.mailgun.webhook_signing_key" />
          </Suspense>
        </Field.Description>
      );
    }

    case "mime.webhook_token": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.field_sources.mime.webhook_token" />
          </Suspense>
        </Field.Description>
      );
    }

    case "ses.webhook_token": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.field_sources.ses.webhook_token" />
          </Suspense>
        </Field.Description>
      );
    }

    case "ses.topic_arn": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.field_sources.ses.topic_arn" />
          </Suspense>
        </Field.Description>
      );
    }

    case "ses.access_key_id": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.field_sources.ses.access_key_id" />
          </Suspense>
        </Field.Description>
      );
    }

    case "ses.secret_access_key": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.field_sources.ses.secret_access_key" />
          </Suspense>
        </Field.Description>
      );
    }

    case "ses.region": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.field_sources.ses.region" />
          </Suspense>
        </Field.Description>
      );
    }

    case "ses.bucket": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.field_sources.ses.bucket" />
          </Suspense>
        </Field.Description>
      );
    }

    default: {
      return null;
    }
  }
};

/** Where the inbound domain's MX records point, for the provider. */
const InboundEmailDomainNote = ({ provider }: { provider: string }) => {
  switch (provider) {
    case "sendgrid": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.domain_sendgrid_description" />
          </Suspense>
        </Field.Description>
      );
    }

    case "resend": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.domain_resend_description" />
          </Suspense>
        </Field.Description>
      );
    }

    case "mailgun": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.domain_mailgun_description" />
          </Suspense>
        </Field.Description>
      );
    }

    case "mime": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.domain_mime_description" />
          </Suspense>
        </Field.Description>
      );
    }

    case "ses": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.inbound_email.domain_ses_description" />
          </Suspense>
        </Field.Description>
      );
    }

    default: {
      return null;
    }
  }
};

/** How the provider is told to post received mail to the webhook URL. */
const InboundEmailWebhookNote = ({
  provider,
}: {
  provider: InboundEmailProvider;
}) => {
  switch (provider.id) {
    case "sendgrid": {
      return (
        <Message message="admin.settings.inbound_email.webhook_url_sendgrid_description" />
      );
    }

    case "resend": {
      return (
        <Message message="admin.settings.inbound_email.webhook_url_resend_description" />
      );
    }

    case "mailgun": {
      return (
        <Message message="admin.settings.inbound_email.webhook_url_mailgun_description" />
      );
    }

    case "mime": {
      return (
        <Message message="admin.settings.inbound_email.webhook_url_mime_description" />
      );
    }

    case "ses": {
      return (
        <Message message="admin.settings.inbound_email.webhook_url_ses_description" />
      );
    }

    default: {
      return (
        <Message
          message="admin.settings.inbound_email.webhook_url_description"
          values={{ provider: provider.displayName }}
        />
      );
    }
  }
};

interface InboundEmailSettingsFieldsProps {
  canEdit: boolean;
  providers: InboundEmailProvider[];
  settings: TenantInboundEmailSettings;
  /** The storefront origin, when the tenant's domain is known. */
  webhookOrigin?: string;
}

/** Where the stored settings stand, and the fields that open on them. */
const InboundEmailSettingsFields = ({
  canEdit,
  providers,
  settings,
  webhookOrigin,
}: InboundEmailSettingsFieldsProps) => {
  const status = inboundEmailSettingsStatus(settings);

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

  const replyAddress = settings.domain
    ? inboundReplyAddressPattern(settings.domain)
    : undefined;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <StatusChip status={statusTone[status]}>
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <InboundEmailStatusLabel status={status} />
          </Suspense>
        </StatusChip>
        <p className="text-sm text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <InboundEmailStatusDescription status={status} />
          </Suspense>
        </p>
      </div>

      {/* A save refreshes the settings; keying on them remounts the fields
          on what the API stored, behind the new hints. */}
      <ActionForm.Fieldset
        className="grid gap-5"
        disabled={!canEdit}
        key={[
          settings.provider,
          settings.enabled,
          settings.domain,
          settings.ready,
          ...settings.fields.map(
            (field) => `${field.name}=${field.configured}:${field.hint}`
          ),
        ].join(":")}
      >
        <ProviderChoice.Root
          credentialsProvider={credentialsProvider}
          initialProvider={initialProvider}
        >
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.settings.inbound_email.provider" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <ProviderChoice.Select providers={providers} />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                  <Message message="admin.settings.inbound_email.provider_description" />
                </Suspense>
              </Field.Description>
              <ProviderChoice.ChangeNotice>
                <FormMessage variant="warning">
                  <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                    <Message
                      message="admin.settings.inbound_email.provider_change_warning"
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
                  <Message message="admin.settings.inbound_email.enabled" />
                </Suspense>
              </Field.Label>
              <Field.Content>
                <ProviderEnabled.Checkbox>
                  <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                    <Message message="admin.settings.inbound_email.enabled_checkbox" />
                  </Suspense>
                </ProviderEnabled.Checkbox>
                <Field.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                    <Message message="admin.settings.inbound_email.enabled_description" />
                  </Suspense>
                </Field.Description>
              </Field.Content>
            </Field.Root>

            <Field.Root>
              <ProviderEnabled.RequiredLabel>
                <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
                  <Message message="admin.settings.inbound_email.domain" />
                </Suspense>
              </ProviderEnabled.RequiredLabel>
              <Field.Content>
                <ProviderEnabled.RequiredInput
                  autoComplete="off"
                  defaultValue={settings.domain}
                  name="domain"
                  placeholder="reply.example.com"
                  spellCheck={false}
                  type="text"
                />
                <ActionForm.FieldError name="domain" />
              </Field.Content>
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.settings.inbound_email.domain_description" />
                </Suspense>
              </Field.Description>
              {providers.map((provider) => (
                <ProviderChoice.Panel key={provider.id} provider={provider.id}>
                  <InboundEmailDomainNote provider={provider.id} />
                </ProviderChoice.Panel>
              ))}
            </Field.Root>

            {providers.map((provider) => (
              <ProviderChoice.Panel key={provider.id} provider={provider.id}>
                {provider.fields.map((field) => {
                  const state = stateOf(provider.id, field.name);

                  return (
                    <ProviderCredential.Root
                      configured={Boolean(state?.configured)}
                      disabled={!canEdit}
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
                            <InboundEmailCredentialName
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
                        <InboundEmailCredentialSource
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

          {/* The URL is shown before the settings are ready: Resend's
                signing secret, one of the fields that makes them ready, only
                exists once the URL is registered there. */}
          {webhookOrigin
            ? providers.map((provider) => {
                const webhookUrl = inboundEmailWebhookUrl(
                  webhookOrigin,
                  provider
                );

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
                          <Message message="admin.settings.inbound_email.webhook_url" />
                        </Suspense>
                      </Field.Label>
                      <Field.Content>
                        <Identifier.Root>
                          <Identifier.Value>{webhookUrl}</Identifier.Value>
                          <InboundEmailWebhookUrlCopy value={webhookUrl} />
                        </Identifier.Root>
                        <Field.Description>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-3/4" />}
                          >
                            <InboundEmailWebhookNote provider={provider} />
                          </Suspense>
                        </Field.Description>
                      </Field.Content>
                    </Field.Root>
                  </ProviderChoice.Panel>
                );
              })
            : null}

          {replyAddress ? (
            <Field.Root>
              <Field.Label>
                <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
                  <Message message="admin.settings.inbound_email.reply_address" />
                </Suspense>
              </Field.Label>
              <Field.Content>
                <Identifier.Root>
                  <Identifier.Value>{replyAddress}</Identifier.Value>
                  <InboundEmailReplyAddressCopy value={replyAddress} />
                </Identifier.Root>
                <Field.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                    <Message message="admin.settings.inbound_email.reply_address_description" />
                  </Suspense>
                </Field.Description>
              </Field.Content>
            </Field.Root>
          ) : null}
        </ProviderChoice.Root>
      </ActionForm.Fieldset>
    </>
  );
};

interface TenantInboundEmailSettingsFormProps {
  canEdit: boolean;
  /** The saved settings, absent when they or the providers could not be read. */
  initialSettings?: TenantInboundEmailSettings;
  loadErrorMessage?: string;
  providers: InboundEmailProvider[];
  tenantId: string;
  /** The storefront origin, when the tenant's domain is known. */
  webhookOrigin?: string;
}

export const TenantInboundEmailSettingsForm = ({
  canEdit,
  initialSettings,
  loadErrorMessage,
  providers,
  tenantId,
  webhookOrigin,
}: TenantInboundEmailSettingsFormProps) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
            <Message message="admin.settings.inbound_email.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.inbound_email.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <ActionForm.Root
      action={updateTenantInboundEmailSettingsAction}
      className="grid gap-5 sm:max-w-3xl"
    >
      <Reauthentication.Request />
      <input name="tenant_id" type="hidden" value={tenantId} />

      {initialSettings ? (
        <InboundEmailSettingsFields
          canEdit={canEdit}
          providers={providers}
          settings={initialSettings}
          webhookOrigin={webhookOrigin}
        />
      ) : null}

      {canEdit ? null : (
        <FormMessage variant="destructive">
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.settings.admin_only" />
          </Suspense>
        </FormMessage>
      )}

      {loadErrorMessage ? (
        <FormMessage variant="destructive">{loadErrorMessage}</FormMessage>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ActionForm.Submit
            disabled={!canEdit || initialSettings === undefined}
          >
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
