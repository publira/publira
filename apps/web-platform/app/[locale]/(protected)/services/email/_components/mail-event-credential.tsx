import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import * as ProviderCredential from "@publira/ui-components/provider-credential";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import type {
  MailEventCredentialField,
  MailEventCredentialFieldState,
} from "#lib/mail-event-settings-shared";

/** A credential's name; one no catalog names shows the name it is declared under. */
const CredentialName = ({
  field,
  provider,
}: {
  field: string;
  provider: string;
}) => {
  switch (`${provider}.${field}`) {
    case "mailgun.webhook_signing_key": {
      return (
        <Message message="platform.settings.mail_events.fields.mailgun.webhook_signing_key" />
      );
    }

    case "sendgrid.verification_key": {
      return (
        <Message message="platform.settings.mail_events.fields.sendgrid.verification_key" />
      );
    }

    case "ses.topic_arn": {
      return (
        <Message message="platform.settings.mail_events.fields.ses.topic_arn" />
      );
    }

    case "ses.webhook_token": {
      return (
        <Message message="platform.settings.mail_events.fields.ses.webhook_token" />
      );
    }

    default: {
      return field;
    }
  }
};

/** Where a credential comes from: the provider's dashboard, or the operator. */
const CredentialSource = ({
  field,
  provider,
}: {
  field: MailEventCredentialField;
  provider: string;
}) => {
  switch (`${provider}.${field.name}`) {
    case "mailgun.webhook_signing_key": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="platform.settings.mail_events.field_sources.mailgun.webhook_signing_key" />
          </Suspense>
        </Field.Description>
      );
    }

    case "sendgrid.verification_key": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="platform.settings.mail_events.field_sources.sendgrid.verification_key" />
          </Suspense>
        </Field.Description>
      );
    }

    case "ses.topic_arn": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="platform.settings.mail_events.field_sources.ses.topic_arn" />
          </Suspense>
        </Field.Description>
      );
    }

    case "ses.webhook_token": {
      return (
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message
              message="platform.settings.mail_events.field_sources.ses.webhook_token"
              values={{ length: field.minLength }}
            />
          </Suspense>
        </Field.Description>
      );
    }

    default: {
      return null;
    }
  }
};

/**
 * A stored secret shows only its hint until the operator replaces it. Every
 * secret a provider declares is one it requires, so none can be removed on its
 * own.
 */
const SecretControls = ({ configured }: { configured: boolean }) => (
  <>
    <ProviderCredential.While mode="keep">
      <div className="flex flex-wrap items-center gap-3">
        <ProviderCredential.Hint />
        <Suspense fallback={<SkeletonButton className="w-24" />}>
          <ProviderCredential.ModeButton mode="replace">
            <Message message="platform.settings.mail_events.secret_change" />
          </ProviderCredential.ModeButton>
        </Suspense>
      </div>
    </ProviderCredential.While>
    <ProviderCredential.While mode="replace">
      <div className="flex flex-wrap items-center gap-3">
        <ProviderCredential.SecretInput />
        {configured ? (
          <Suspense fallback={<SkeletonButton className="w-32" />}>
            <ProviderCredential.ModeButton mode="keep">
              <Message message="platform.settings.mail_events.secret_change_cancel" />
            </ProviderCredential.ModeButton>
          </Suspense>
        ) : null}
      </div>
    </ProviderCredential.While>
  </>
);

/** One credential `provider` declares, open on what is stored for it. */
export const MailEventCredential = ({
  field,
  provider,
  stored,
}: {
  field: MailEventCredentialField;
  provider: string;
  /** What is stored for the field, or nothing while another provider is. */
  stored?: MailEventCredentialFieldState;
}) => {
  const configured = stored?.configured ?? false;

  return (
    <ProviderCredential.Root
      configured={configured}
      hint={stored?.hint ?? ""}
      name={field.name}
      required={field.required}
    >
      <Field.Root>
        <ProviderCredential.Label>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <CredentialName field={field.name} provider={provider} />
          </Suspense>
        </ProviderCredential.Label>
        <Field.Content>
          {field.secret ? (
            <SecretControls configured={configured} />
          ) : (
            <ProviderCredential.TextInput />
          )}
          <ActionForm.FieldError name={`credential_${field.name}`} />
        </Field.Content>
        <CredentialSource field={field} provider={provider} />
        {field.secret ? (
          <Field.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
              <Message message="platform.settings.mail_events.secret_description" />
            </Suspense>
          </Field.Description>
        ) : null}
      </Field.Root>
    </ProviderCredential.Root>
  );
};
