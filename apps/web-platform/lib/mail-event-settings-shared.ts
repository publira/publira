/** One credential a mail event provider declares, as the server registers it. */
export interface MailEventCredentialField {
  /** The fewest characters a value may have, or 0 for no bound. */
  minLength: number;
  name: string;
  required: boolean;
  /** Stored encrypted and answered back only as a masked hint. */
  secret: boolean;
}

export interface MailEventProvider {
  displayName: string;
  fields: MailEventCredentialField[];
  id: string;
  /** The path of this console the provider posts its reports to. */
  webhookPath: string;
}

export interface MailEventCredentialFieldState {
  configured: boolean;
  /** The masked value of a secret field and the value itself of any other. */
  hint: string;
  name: string;
}

export interface PlatformMailEventSettings {
  enabled: boolean;
  /** One entry per field the stored provider declares. */
  fields: MailEventCredentialFieldState[];
  /** Empty until an operator saves a provider. */
  provider: string;
  /** Enabled, with every required field stored. Only then is a report read. */
  ready: boolean;
  /** The revision the settings were read at. */
  revision: bigint;
}

export type MailEventSettingsStatus =
  | "disabled"
  | "incomplete"
  | "ready"
  | "unset";

export const mailEventSettingsStatus = (
  settings: PlatformMailEventSettings
): MailEventSettingsStatus => {
  if (settings.ready) {
    return "ready";
  }

  if (settings.enabled) {
    return "incomplete";
  }

  return settings.provider === "" ? "unset" : "disabled";
};

/**
 * What stands in the webhook URL for the stored token, which the console never
 * shows back.
 */
export const WEBHOOK_TOKEN_PLACEHOLDER = "<token>";

/**
 * The field whose value the provider sends back as the password of the URL's
 * basic auth. A provider that declares none signs its requests instead.
 */
const WEBHOOK_TOKEN_FIELD = "webhook_token";

/** The URL to register with the provider, on this console's `origin`. */
export const mailEventWebhookUrl = (
  origin: string,
  provider: Pick<MailEventProvider, "fields" | "webhookPath">
): string => {
  const url = new URL(provider.webhookPath, origin);

  return provider.fields.some((field) => field.name === WEBHOOK_TOKEN_FIELD)
    ? `${url.protocol}//events:${WEBHOOK_TOKEN_PLACEHOLDER}@${url.host}${url.pathname}`
    : url.href;
};
