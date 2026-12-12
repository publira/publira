"use server";

import type { Locale } from "@publira/i18n";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { updateNotificationSettings } from "#lib/auth";
import { tenantIdFormSchema } from "#lib/auth-input";
import {
  requirePublicSession,
  withPublicSessionReauth,
} from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { localeFormSchema, requireFormLocale } from "#lib/locale-form";
import { getMessagesFor } from "#lib/messages";
import { settingsFormNotice, settingsNoticePath } from "#lib/settings-notice";
import type { SettingsScreen } from "#lib/settings-notice";

const NOTIFICATION_SETTINGS_RETURN_TO =
  "/settings/notifications" satisfies SettingsScreen;

const updateNotificationSettingsFormSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  // A switch submits "on" and an unchecked one nothing at all, so a missing
  // field is a switch that is off.
  const switchSchema = z
    .literal("on", {
      error: t("storefront.settings.notification_preferences_invalid"),
    })
    .optional()
    .transform((value) => value === "on");

  return z.object({
    announcementsEmailEnabled: switchSchema,
    announcementsInboxEnabled: switchSchema,
    announcementsMobilePushEnabled: switchSchema,
    announcementsWebPushEnabled: switchSchema,
    commentsEmailEnabled: switchSchema,
    commentsInboxEnabled: switchSchema,
    followedCreatorsEmailEnabled: switchSchema,
    followedCreatorsInboxEnabled: switchSchema,
    followedCreatorsMobilePushEnabled: switchSchema,
    followedCreatorsWebPushEnabled: switchSchema,
    followedEpisodesEmailEnabled: switchSchema,
    followedEpisodesInboxEnabled: switchSchema,
    followedEpisodesMobilePushEnabled: switchSchema,
    followedEpisodesWebPushEnabled: switchSchema,
    locale: localeFormSchema,
    tenantId,
  });
};

export const updateNotificationSettingsAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  // The locale field falls back rather than failing, so a rejected submission
  // is still worded in the reader's language.
  const submittedLocale = requireFormLocale(formData.get("locale"));

  const schema = await updateNotificationSettingsFormSchema(submittedLocale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      announcementsEmailEnabled: "value",
      announcementsInboxEnabled: "value",
      announcementsMobilePushEnabled: "value",
      announcementsWebPushEnabled: "value",
      commentsEmailEnabled: "value",
      commentsInboxEnabled: "value",
      followedCreatorsEmailEnabled: "value",
      followedCreatorsInboxEnabled: "value",
      followedCreatorsMobilePushEnabled: "value",
      followedCreatorsWebPushEnabled: "value",
      followedEpisodesEmailEnabled: "value",
      followedEpisodesInboxEnabled: "value",
      followedEpisodesMobilePushEnabled: "value",
      followedEpisodesWebPushEnabled: "value",
      locale: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    const errorPath = await settingsNoticePath(
      submittedLocale,
      String(formData.get("tenantId") ?? ""),
      NOTIFICATION_SETTINGS_RETURN_TO,
      settingsFormNotice(parsed.error, {}, "notification_preferences_invalid")
    );

    redirect(errorPath);
  }

  const { locale, tenantId, ...preferences } = parsed.data;

  const accessToken = await requirePublicSession(
    locale,
    NOTIFICATION_SETTINGS_RETURN_TO,
    tenantId
  );

  const updated = await withPublicSessionReauth(
    locale,
    NOTIFICATION_SETTINGS_RETURN_TO,
    () => updateNotificationSettings(tenantId, preferences, accessToken),
    tenantId
  );

  if (!updated) {
    const errorPath = await settingsNoticePath(
      locale,
      tenantId,
      NOTIFICATION_SETTINGS_RETURN_TO,
      "notification_preferences_update_failed"
    );

    redirect(errorPath);
  }

  const successPath = await settingsNoticePath(
    locale,
    tenantId,
    NOTIFICATION_SETTINGS_RETURN_TO,
    "notification_preferences_updated"
  );

  redirect(successPath);
};
