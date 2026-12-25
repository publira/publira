import { basicAuthWebhookUrl } from "./storefront-url";

/** One credential a mail event provider declares, as the server registers it. */
export interface MailEventCredentialField {
  name: string;
  /** Stored encrypted and answered back only as a masked hint. */
  secret: boolean;
  required: boolean;
}

export interface MailEventProvider {
  id: string;
  displayName: string;
  fields: MailEventCredentialField[];
  /** The storefront path the provider posts its reports to. */
  webhookPath: string;
}

export interface MailEventCredentialFieldState {
  name: string;
  configured: boolean;
  /** The masked value of a secret field and the value itself of any other. */
  hint: string;
}

export interface TenantMailEventSettings {
  /** Empty until the tenant saves a provider. */
  provider: string;
  enabled: boolean;
  /** One entry per field the stored provider declares. */
  fields: MailEventCredentialFieldState[];
  /**
   * Enabled, with every required field stored. Only then are the provider's
   * reports accepted.
   */
  ready: boolean;
  /**
   * The revision the settings were read at, which a save sends back so the API
   * refuses it once another save has moved the settings on; `0n` means none
   * have been saved yet.
   */
  revision: bigint;
}

export type MailEventSettingsStatus =
  | "disabled"
  | "incomplete"
  | "ready"
  | "unset";

export const mailEventSettingsStatus = (
  settings: TenantMailEventSettings
): MailEventSettingsStatus => {
  if (settings.ready) {
    return "ready";
  }

  if (settings.enabled) {
    return "incomplete";
  }

  return settings.fields.some((field) => field.configured)
    ? "disabled"
    : "unset";
};

/**
 * The URL to register with the provider, on the storefront `origin`. SNS signs
 * what it delivers for `ses`, but any AWS account's topic could be subscribed
 * to the URL, so its URL also carries the token the tenant stores.
 */
export const mailEventWebhookUrl = (
  origin: string,
  provider: Pick<MailEventProvider, "id" | "webhookPath">
): string =>
  provider.id === "ses"
    ? basicAuthWebhookUrl(origin, provider.webhookPath, "events")
    : `${origin}${provider.webhookPath}`;
