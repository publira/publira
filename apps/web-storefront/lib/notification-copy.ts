import type { Locale } from "@publira/i18n";
import { formatDate } from "@publira/utils";
import { z } from "zod";

import { episodePath } from "./episode-path";
import type { StorefrontMessageAccessor } from "./messages";
import { getMessagesFor } from "./messages";

export const NOTIFICATION_TYPE_EPISODE_PUBLISHED = "episode_published";
export const NOTIFICATION_TYPE_COMMENT_APPROVED = "comment_approved";
export const NOTIFICATION_TYPE_COMMENT_HIDDEN = "comment_hidden";
export const NOTIFICATION_TYPE_ANNOUNCEMENT_POSTED = "announcement_posted";
export const NOTIFICATION_TYPE_DATA_EXPORT_READY = "data_export_ready";

/** Where an `announcement_posted` row takes the reader: the whole inbox. */
const ANNOUNCEMENTS_HREF = "/announcements";

/**
 * Where a `data_export_ready` row takes the reader: the account settings,
 * whose section downloads the archive.
 */
const DATA_EXPORT_HREF = "/settings";

/** The `hidden_reason` categories `comment_hidden` carries. */
const COMMENT_HIDDEN_REASON_STAFF = "staff";
const COMMENT_HIDDEN_REASON_AUTO_REPORTS = "auto_reports";

/**
 * Public IDs that can sit in a path segment. Anything else is dropped so a
 * payload cannot push the inbox onto `//`, query strings, or another origin.
 */
const resourceIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,64}$/u);

const labelSchema = z.string().trim().min(1);

const hiddenReasonSchema = z.enum([
  COMMENT_HIDDEN_REASON_STAFF,
  COMMENT_HIDDEN_REASON_AUTO_REPORTS,
]);

/**
 * Invalid or empty values become `undefined` so one bad field does not drop
 * the rest of the object.
 */
const optionalResourceId = z.preprocess((value) => {
  const parsed = resourceIdSchema.safeParse(value);

  return parsed.success ? parsed.data : undefined;
}, resourceIdSchema.optional());

const optionalLabel = z.preprocess((value) => {
  const parsed = labelSchema.safeParse(value);

  return parsed.success ? parsed.data : undefined;
}, labelSchema.optional());

/**
 * A category this build does not know reads as no category at all, so a reason
 * added on the server later shows the plain sentence rather than nothing.
 */
const optionalHiddenReason = z.preprocess((value) => {
  const parsed = hiddenReasonSchema.safeParse(value);

  return parsed.success ? parsed.data : undefined;
}, hiddenReasonSchema.optional());

/**
 * Known inbox fields only. A bad value on one field becomes `undefined` so the
 * rest of the payload can still be used.
 */
const payloadSchema = z.object({
  announcement_title: optionalLabel,
  episode_id: optionalResourceId,
  episode_title: optionalLabel,
  // An instant is checked where it is formatted, which words the row without a
  // date when it cannot read one.
  expires_at: optionalLabel,
  hidden_reason: optionalHiddenReason,
  series_id: optionalResourceId,
  series_title: optionalLabel,
});

export type NotificationPayload = z.output<typeof payloadSchema>;

export interface NotificationDisplay {
  description: string;
  href?: string;
  title: string;
}

/**
 * The episode a notification is about, or `undefined` when the payload carries
 * neither title. Quoting and the order of the two titles differ per language,
 * so each shape is its own key rather than a string this module assembles.
 */
const episodeSubject = async (
  locale: Locale,
  payload: NotificationPayload
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  if (payload.episode_title && payload.series_title) {
    return t("storefront.notifications.episode_subject_with_series", {
      episode_title: payload.episode_title,
      series_title: payload.series_title,
    });
  }

  if (payload.episode_title) {
    return t("storefront.notifications.episode_subject", {
      episode_title: payload.episode_title,
    });
  }

  if (payload.series_title) {
    return t("storefront.notifications.episode_subject_series", {
      series_title: payload.series_title,
    });
  }

  return undefined;
};

const isCommentNotification = (notificationType: string): boolean =>
  notificationType === NOTIFICATION_TYPE_COMMENT_APPROVED ||
  notificationType === NOTIFICATION_TYPE_COMMENT_HIDDEN;

/**
 * Where a row takes the reader. A comment type lands on the episode page like
 * every other one: the section is a dialog on the page after the last, so no
 * URL of its own puts a reader in front of it.
 */
export const notificationHref = (
  payload: NotificationPayload
): string | undefined => {
  if (payload.series_id && payload.episode_id) {
    return episodePath(payload.series_id, payload.episode_id);
  }

  if (payload.series_id) {
    return `/series/${payload.series_id}`;
  }

  return undefined;
};

export const parseNotificationPayload = (raw: string): NotificationPayload => {
  const trimmed = raw.trim();

  if (!trimmed) {
    return {};
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    const result = payloadSchema.safeParse(parsed);

    return result.success ? result.data : {};
  } catch {
    return {};
  }
};

/**
 * What took the comment down. The reader is told the category rather than the
 * moderator's note, and a payload without one still gets a whole sentence.
 */
const commentHiddenDescription = (
  t: StorefrontMessageAccessor,
  payload: NotificationPayload,
  subject: string
): string => {
  if (payload.hidden_reason === COMMENT_HIDDEN_REASON_STAFF) {
    return t("storefront.notifications.comment_hidden_description_staff", {
      subject,
    });
  }

  if (payload.hidden_reason === COMMENT_HIDDEN_REASON_AUTO_REPORTS) {
    return t("storefront.notifications.comment_hidden_description_reports", {
      subject,
    });
  }

  return t("storefront.notifications.comment_hidden_description", { subject });
};

/**
 * The sentence announcing a new episode. A series title alone has a sentence
 * of its own: the series-only subject is a phrase written to sit mid-sentence
 * in the comment copy, and starting this sentence with it would start it in
 * lower case.
 */
const episodePublishedDescription = async (
  locale: Locale,
  payload: NotificationPayload
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (payload.series_title && !payload.episode_title) {
    return t("storefront.notifications.episode_published_description_series", {
      series_title: payload.series_title,
    });
  }

  const subject =
    (await episodeSubject(locale, payload)) ??
    t("storefront.notifications.episode_published_subject_unknown");

  return t("storefront.notifications.episode_published_description", {
    subject,
  });
};

/**
 * Inbox copy is assembled here from `notification_type` + payload. The API
 * does not store title/body. Unknown types stay in the list as a generic row.
 * `timeZone` is the tenant's display zone, which names the day a date in the
 * copy falls on.
 */
export const notificationDisplay = async (
  notificationType: string,
  payload: NotificationPayload,
  locale: Locale,
  timeZone: string
): Promise<NotificationDisplay> => {
  const t = await getMessagesFor(locale);
  const href = notificationHref(payload);
  const type = notificationType.trim();

  if (type === NOTIFICATION_TYPE_DATA_EXPORT_READY) {
    const expiresOn = formatDate(payload.expires_at ?? "", {
      fallback: "",
      locale,
      timeZone,
    });

    return {
      description: expiresOn
        ? t("storefront.notifications.data_export_ready_description", {
            date: expiresOn,
          })
        : t("storefront.notifications.data_export_ready_description_unknown"),
      href: DATA_EXPORT_HREF,
      title: t("storefront.notifications.data_export_ready_title"),
    };
  }

  if (type === NOTIFICATION_TYPE_ANNOUNCEMENT_POSTED) {
    // The row links at the inbox rather than at one announcement: its payload
    // names no announcement, and the list is where the mark-as-read control
    // is.
    return {
      description: payload.announcement_title
        ? t("storefront.notifications.announcement_posted_description", {
            title: payload.announcement_title,
          })
        : t("storefront.notifications.announcement_posted_description_unknown"),
      href: ANNOUNCEMENTS_HREF,
      title: t("storefront.notifications.announcement_posted_title"),
    };
  }

  if (type === NOTIFICATION_TYPE_EPISODE_PUBLISHED) {
    return {
      href,
      description: await episodePublishedDescription(locale, payload),
      title: t("storefront.notifications.episode_published_title"),
    };
  }

  if (isCommentNotification(type)) {
    const subject =
      (await episodeSubject(locale, payload)) ??
      t("storefront.notifications.comment_subject_unknown");

    if (type === NOTIFICATION_TYPE_COMMENT_APPROVED) {
      return {
        href,
        description: t(
          "storefront.notifications.comment_approved_description",
          {
            subject,
          }
        ),
        title: t("storefront.notifications.comment_approved_title"),
      };
    }

    return {
      href,
      description: commentHiddenDescription(t, payload, subject),
      title: t("storefront.notifications.comment_hidden_title"),
    };
  }

  return {
    href,
    description: t("storefront.notifications.unknown_description"),
    title: t("storefront.notifications.unknown_title"),
  };
};
