import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  getMyAccount,
  getNotificationSettings,
  UNSAVED_NOTIFICATION_PREFERENCE_CELLS,
} from "#lib/auth";
import {
  requirePublicSession,
  withPublicSessionReauth,
} from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { pushSubscriptionOwnerKey } from "#lib/push-subscription-owner";
import { getTenantWebPushPublicKey } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

import { SettingsFlash } from "../_components/settings-flash";
import { BrowserNotificationsCard } from "./_components/browser-notifications-card";
import { NotificationPreferencesGrid } from "./_components/notification-preferences-grid";
import { updateNotificationSettingsAction } from "./_lib/actions";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("storefront.settings.tab_notifications") };
};

const NOTIFICATION_SETTINGS_RETURN_TO = "/settings/notifications";

const NotificationsSection = async () => {
  const [locale, tenantId] = await Promise.all([getLocale(), getTenantId()]);
  await requirePublicSession(locale, NOTIFICATION_SETTINGS_RETURN_TO, tenantId);

  const preferences =
    (await withPublicSessionReauth(
      locale,
      NOTIFICATION_SETTINGS_RETURN_TO,
      () => getNotificationSettings(tenantId),
      tenantId
    )) ?? UNSAVED_NOTIFICATION_PREFERENCE_CELLS;

  return (
    <section className="border border-border bg-card p-6">
      <h2 className="mb-2 text-lg font-semibold">
        <Suspense fallback={<SkeletonLine className="h-6 w-40" />}>
          <Message message="storefront.settings.notification_preferences_heading" />
        </Suspense>
      </h2>
      <p className="mb-4 text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
          <Message message="storefront.settings.notification_preferences_help" />
        </Suspense>
      </p>
      <form action={updateNotificationSettingsAction} className="space-y-6">
        <LocaleField />
        <input name="tenantId" type="hidden" value={tenantId} />

        <NotificationPreferencesGrid initialCells={preferences} />

        <div className="flex justify-end">
          <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
            <button
              className="inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
              type="submit"
            >
              <Message message="storefront.settings.save" />
            </button>
          </Suspense>
        </div>
      </form>
    </section>
  );
};

/**
 * Whether this browser receives the pushes the grid's Web Push column chooses,
 * offered only where they can actually be delivered: a
 * platform that has not configured Web Push publishes no VAPID key, and
 * `RegisterPushDevice` refuses a web registration there, so the card is left
 * out rather than shown as a switch every subscription would fail behind.
 * So is a session whose account cannot be read: the switch records whom it
 * registered the browser for, and there is no one to record.
 */
const BrowserNotificationsSection = async () => {
  const [locale, tenantId] = await Promise.all([getLocale(), getTenantId()]);

  const [vapidPublicKey, me] = await Promise.all([
    getTenantWebPushPublicKey(tenantId),
    getMyAccount(tenantId),
  ]);

  if (!(vapidPublicKey && me)) {
    return null;
  }

  return (
    <BrowserNotificationsCard
      locale={locale}
      ownerKey={pushSubscriptionOwnerKey(tenantId, me.publicId)}
      tenantId={tenantId}
      vapidPublicKey={vapidPublicKey}
    />
  );
};

const NotificationsSectionFallback = () => (
  <section className="space-y-4 border border-border bg-card p-6">
    <SkeletonLine className="mb-4 h-6 w-40" />
    <Skeleton className="h-20 w-full" />
  </section>
);

const NotificationsSettingsPage = ({
  searchParams,
}: PageProps<"/[tenant_id]/[locale]/settings/notifications">) => (
  <div className="space-y-6">
    <Suspense fallback={null}>
      <SettingsFlash searchParams={searchParams} />
    </Suspense>
    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="storefront.settings.notification_preferences_error" />
        </Suspense>
      }
    >
      <Suspense fallback={<NotificationsSectionFallback />}>
        <NotificationsSection />
      </Suspense>
    </SectionErrorBoundary>
    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="storefront.settings.browser_notifications_error" />
        </Suspense>
      }
    >
      <Suspense fallback={<NotificationsSectionFallback />}>
        <BrowserNotificationsSection />
      </Suspense>
    </SectionErrorBoundary>
  </div>
);

export default NotificationsSettingsPage;
