"use client";

import * as Identifier from "@publira/ui-components/identifier";

import { useClientMessages } from "#components/client-message";

/** Copies the URL a payment provider sends its notifications to. */
export const PaymentWebhookUrlCopy = ({ value }: { value: string }) => {
  const t = useClientMessages();

  return (
    <Identifier.Copy
      aria-label={t("admin.settings.payment.copy_webhook_url")}
      value={value}
    />
  );
};

/** Copies the URL App Store Server Notifications are sent to. */
export const AppStoreNotificationUrlCopy = ({ value }: { value: string }) => {
  const t = useClientMessages();

  return (
    <Identifier.Copy
      aria-label={t(
        "admin.settings.store_payment.app_store.copy_notification_url"
      )}
      value={value}
    />
  );
};

/** Copies the URL Google Play developer notifications are pushed to. */
export const GooglePlayNotificationUrlCopy = ({ value }: { value: string }) => {
  const t = useClientMessages();

  return (
    <Identifier.Copy
      aria-label={t(
        "admin.settings.store_payment.google_play.copy_notification_url"
      )}
      value={value}
    />
  );
};

/** Copies the service account to invite in the Play Console. */
export const ServiceAccountEmailCopy = ({ value }: { value: string }) => {
  const t = useClientMessages();

  return (
    <Identifier.Copy
      aria-label={t(
        "admin.settings.store_payment.google_play.copy_service_account_email"
      )}
      value={value}
    />
  );
};
