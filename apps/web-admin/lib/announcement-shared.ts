import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";

import type { CursorPageTokens } from "#lib/cursor-page";

/** The longest title and body one language of an announcement takes. */
export const ANNOUNCEMENT_TITLE_MAX_LENGTH = 120;
export const ANNOUNCEMENT_BODY_MAX_LENGTH = 2000;

/**
 * Which readers an announcement's notification reaches: those whose
 * notification preferences take announcements, or every reader whatever their
 * preferences say.
 */
export type AnnouncementDeliveryValue = "everyone" | "preferred";

/** Whether a subscription condition asks for a live subscription or one that ended. */
export type AnnouncementSubscriptionStateValue = "active" | "ended";

/**
 * One condition of a targeted announcement's audience. Each type appears at
 * most once in an audience, and a reader has to meet every one.
 *
 * A series or a plan is held by the primary key the requests name it by.
 */
export type AnnouncementAudienceCondition =
  | { type: "follows_series"; seriesId: string }
  | { type: "bought_series_episode"; seriesId: string }
  | {
      type: "subscription";
      /** Empty for a subscription to any plan. */
      planId: string;
      state: AnnouncementSubscriptionStateValue;
    }
  | { type: "never_purchased" }
  | { type: "last_read_days_ago"; days: number }
  | { type: "signed_up_within_days"; days: number }
  | { type: "locale"; locale: Locale }
  | { type: "has_mobile_push_device" };

export type AnnouncementConditionType = AnnouncementAudienceCondition["type"];

export interface AnnouncementItem {
  id: string;
  /** The title in the tenant's default language, else the oldest. */
  title: string;
  /** The body in the same language as {@link title}. */
  body: string;
  /** Every language the announcement was written in, in the registry's order. */
  translatedLocales: readonly Locale[];
  linkUrl: string;
  createdAt: string;
  delivery: AnnouncementDeliveryValue;
  /** Whether the site is showing this announcement as a banner right now. */
  pinned: boolean;
  /** The instant the banner stops at. Empty when it has no end. */
  pinnedUntil: string;
  /** Every language's title and body, the form's starting values on edit. */
  translations: readonly AnnouncementTranslation[];
  /** The readers it is addressed to; `null` addresses everyone who opens the site. */
  audience: readonly AnnouncementAudienceCondition[] | null;
  /**
   * The instant it was asked to go out at. Empty on one posted before an
   * announcement could be scheduled.
   */
  deliverAt: string;
  /** The instant it went out. Empty while it is scheduled, the one time it can be edited. */
  deliveredAt: string;
  /** The readers its notification was written for; 0 until the worker has delivered it. */
  deliveredCount: bigint;
  /** The readers who have opened it. */
  openedCount: bigint;
}

/** One language's title and body of an announcement as it was stored. */
export interface AnnouncementTranslation {
  locale: Locale;
  title: string;
  body: string;
}

export type ListAnnouncementsResult = CursorPageTokens &
  (
    | {
        ok: true;
        announcements: AnnouncementItem[];
      }
    | {
        ok: false;
        message: string;
        announcements: AnnouncementItem[];
        /** The API rejected the session — the page raises the login redirect. */
        requiresSignIn: boolean;
      }
  );

/**
 * What a refused announcement says about one field, under the name it posts by,
 * but for the two that are posted more than once: `audience` is the set of
 * conditions and `audience.<type>` one condition's inputs, and
 * {@link translationFieldName} names a language's title and body.
 */
export type AnnouncementFieldErrors = Partial<Record<string, string>>;

/**
 * The key of a language's title or body in {@link AnnouncementFieldErrors},
 * whose `locale` is absent or empty for the tenant's default language.
 */
export const translationFieldName = (
  field: "body" | "title",
  locale?: string
): string => (locale ? `${field}.${locale}` : field);

export type CreateAnnouncementActionState =
  ActionForm.State<AnnouncementFieldErrors>;

/** One language's title and body of an announcement being written. */
export interface AnnouncementTranslationInput {
  /** Empty names the tenant's default language. */
  locale: Locale | "";
  title: string;
  body: string;
}
