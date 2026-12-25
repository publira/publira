"use client";

import * as Identifier from "@publira/ui-components/identifier";

import { useClientMessages } from "#components/client-message";

/** Copies the URL the provider posts its reports to. */
export const MailEventWebhookUrlCopy = ({ value }: { value: string }) => {
  const t = useClientMessages();

  return (
    <Identifier.Copy
      aria-label={t("platform.settings.mail_events.copy_webhook_url")}
      value={value}
    />
  );
};
