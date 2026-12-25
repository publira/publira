import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { StatusChip } from "@publira/ui-components/badge";
import type { BadgeTone } from "@publira/ui-components/badge";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import * as Identifier from "@publira/ui-components/identifier";
import * as ProviderChoice from "@publira/ui-components/provider-choice";
import * as ProviderEnabled from "@publira/ui-components/provider-enabled";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Fragment, Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import {
  mailEventSettingsStatus,
  mailEventWebhookUrl,
} from "#lib/mail-event-settings-shared";
import type {
  MailEventProvider,
  MailEventSettingsStatus,
  PlatformMailEventSettings,
} from "#lib/mail-event-settings-shared";

import { updatePlatformMailEventSettingsAction } from "../_lib/mail-event-actions";
import { MailEventCredential } from "./mail-event-credential";
import { MailEventWebhookUrlCopy } from "./mail-event-webhook-url-copy";

const statusTone: Record<MailEventSettingsStatus, BadgeTone> = {
  disabled: "muted",
  incomplete: "warning",
  ready: "success",
  unset: "muted",
};

const StatusLabel = ({ status }: { status: MailEventSettingsStatus }) => {
  switch (status) {
    case "disabled": {
      return (
        <Message message="platform.settings.mail_events.status.disabled" />
      );
    }

    case "incomplete": {
      return (
        <Message message="platform.settings.mail_events.status.incomplete" />
      );
    }

    case "ready": {
      return <Message message="platform.settings.mail_events.status.ready" />;
    }

    default: {
      return <Message message="platform.settings.mail_events.status.unset" />;
    }
  }
};

/** What happens to a report in each state. */
const StatusDescription = ({ status }: { status: MailEventSettingsStatus }) => {
  switch (status) {
    case "disabled": {
      return (
        <Message message="platform.settings.mail_events.status.disabled_description" />
      );
    }

    case "incomplete": {
      return (
        <Message message="platform.settings.mail_events.status.incomplete_description" />
      );
    }

    case "ready": {
      return (
        <Message message="platform.settings.mail_events.status.ready_description" />
      );
    }

    default: {
      return (
        <Message message="platform.settings.mail_events.status.unset_description" />
      );
    }
  }
};

/** How the provider is told to post its reports to the webhook URL. */
const WebhookNote = ({ provider }: { provider: MailEventProvider }) => {
  switch (provider.id) {
    case "mailgun": {
      return (
        <Message message="platform.settings.mail_events.webhook_url_mailgun_description" />
      );
    }

    case "sendgrid": {
      return (
        <Message message="platform.settings.mail_events.webhook_url_sendgrid_description" />
      );
    }

    case "ses": {
      return (
        <Message message="platform.settings.mail_events.webhook_url_ses_description" />
      );
    }

    default: {
      return (
        <Message
          message="platform.settings.mail_events.webhook_url_description"
          values={{ provider: provider.displayName }}
        />
      );
    }
  }
};

/** The URL to register with `provider`, and where to register it. */
const WebhookUrl = ({
  origin,
  provider,
}: {
  origin: string;
  provider: MailEventProvider;
}) => {
  const url = mailEventWebhookUrl(origin, provider);

  return (
    <Field.Root>
      <Field.Label>
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <Message message="platform.settings.mail_events.webhook_url" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <Identifier.Root>
          <Identifier.Value>{url}</Identifier.Value>
          <MailEventWebhookUrlCopy value={url} />
        </Identifier.Root>
      </Field.Content>
      <Field.Description>
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          <WebhookNote provider={provider} />
        </Suspense>
      </Field.Description>
      <Field.Description>
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          <Message message="platform.settings.mail_events.webhook_url_reachability" />
        </Suspense>
      </Field.Description>
    </Field.Root>
  );
};

interface MailEventSettingsFieldsProps {
  providers: MailEventProvider[];
  settings: PlatformMailEventSettings;
  /** The origin operators open this console on, when the request names one. */
  webhookOrigin: string | null;
}

const MailEventSettingsFields = ({
  providers,
  settings,
  webhookOrigin,
}: MailEventSettingsFieldsProps) => {
  const status = mailEventSettingsStatus(settings);

  const storedProvider = providers.find(
    (provider) => provider.id === settings.provider
  );

  const credentialsProvider = settings.fields.some((field) => field.configured)
    ? settings.provider
    : "";

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <StatusChip status={statusTone[status]}>
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <StatusLabel status={status} />
          </Suspense>
        </StatusChip>
        <p className="text-sm text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <StatusDescription status={status} />
          </Suspense>
        </p>
      </div>

      <input name="revision" type="hidden" value={String(settings.revision)} />

      <ProviderChoice.Root
        credentialsProvider={credentialsProvider}
        initialProvider={storedProvider?.id ?? providers[0]?.id ?? ""}
      >
        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="platform.settings.mail_events.provider" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <ProviderChoice.Select providers={providers} />
            <ProviderChoice.ChangeNotice>
              <FormMessage variant="warning">
                <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                  <Message
                    message="platform.settings.mail_events.provider_change_warning"
                    values={{
                      provider:
                        storedProvider?.displayName ?? credentialsProvider,
                    }}
                  />
                </Suspense>
              </FormMessage>
            </ProviderChoice.ChangeNotice>
          </Field.Content>
          <Field.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
              <Message message="platform.settings.mail_events.provider_description" />
            </Suspense>
          </Field.Description>
        </Field.Root>

        <ProviderEnabled.Root initialEnabled={settings.enabled}>
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                <Message message="platform.settings.mail_events.enabled" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <ProviderEnabled.Checkbox>
                <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                  <Message message="platform.settings.mail_events.enabled_checkbox" />
                </Suspense>
              </ProviderEnabled.Checkbox>
            </Field.Content>
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                <Message message="platform.settings.mail_events.enabled_description" />
              </Suspense>
            </Field.Description>
          </Field.Root>

          {providers.map((provider) => (
            <ProviderChoice.Panel key={provider.id} provider={provider.id}>
              {provider.fields.map((field) => (
                <MailEventCredential
                  field={field}
                  key={field.name}
                  provider={provider.id}
                  stored={
                    provider.id === settings.provider
                      ? settings.fields.find(
                          (state) => state.name === field.name
                        )
                      : undefined
                  }
                />
              ))}
              {/* Shown before anything is saved: SendGrid gives its
                  verification key only once the URL is registered there. */}
              {webhookOrigin ? (
                <WebhookUrl origin={webhookOrigin} provider={provider} />
              ) : null}
            </ProviderChoice.Panel>
          ))}
        </ProviderEnabled.Root>
      </ProviderChoice.Root>
    </>
  );
};

type MailEventSettingsFormProps =
  | MailEventSettingsFieldsProps
  | { loadErrorMessage: string };

export const MailEventSettingsForm = (props: MailEventSettingsFormProps) => {
  const loaded = "settings" in props;

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-56" />}>
              <Message message="platform.settings.mail_events.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message message="platform.settings.mail_events.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <ActionForm.Root
        action={updatePlatformMailEventSettingsAction}
        className="grid gap-5 sm:max-w-3xl"
      >
        <Reauthentication.Request />
        {loaded ? (
          // A save refreshes the settings; the new revision remounts the
          // fields on what the API stored, behind the new hints.
          <Fragment key={props.settings.revision}>
            <MailEventSettingsFields {...props} />
          </Fragment>
        ) : (
          <FormMessage variant="destructive">
            {props.loadErrorMessage}
          </FormMessage>
        )}
        <div className="flex flex-wrap gap-3">
          <Suspense fallback={<SkeletonButton className="w-20" />}>
            <ActionForm.Submit disabled={!loaded}>
              <Message message="platform.common.save" />
            </ActionForm.Submit>
          </Suspense>
        </div>
      </ActionForm.Root>
    </ConsoleSection.Root>
  );
};
