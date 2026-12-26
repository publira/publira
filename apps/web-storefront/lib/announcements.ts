import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  ConnectError,
  isExpectedNullableRpcError,
  isMissingResourceRpcError,
  isUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { AnnouncementItem } from "@publira/api-client/public/types";
import type { Locale } from "@publira/i18n";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import type { CachedReadResult } from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";
import { z } from "zod";

import {
  apiClient,
  buildClientAddressHeaders,
  buildSessionHeaders,
} from "./api-client";
import { tenantIdSchema } from "./auth-input";
import { applyOutsideChangeCacheLife } from "./cached-read";
import { getMessagesFor } from "./messages";
import { toSafeOperatorLinkUrl } from "./operator-link";
import { localizedReadFailure } from "./read-failure";
import { publishedLocalesFrom, servedLocaleFrom } from "./served-locale";
import { resolveAccessToken } from "./session";

export interface MemberAnnouncementItem {
  id: string;
  title: string;
  body: string;
  /**
   * Where the row's link goes, or null when the announcement has none or its
   * link is not one this site may follow — the decision the announcement's own
   * page, the banner, and the mark-read Action take too.
   */
  linkUrl: string | null;
  isRead: boolean;
  createdAt: string;
  /**
   * The locale of the translation the title and body were taken from. It
   * differs from the locale the reader asked for when the announcement was not
   * written in that one.
   */
  locale: Locale;
}

/**
 * Tag the cached inbox read carries, so `updateTag` in the Server Action
 * makes a mark-read visible on the next list render. The tenant console
 * publishes announcements without this storefront, so both reads also declare
 * `OUTSIDE_CHANGE_CACHE_LIFE`.
 */
export const announcementsCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:announcements`;

/**
 * `locale` reaches the read as an argument rather than being resolved inside
 * the cached scope, so the wording a failure is stored with belongs to the
 * cache key instead of to whichever request filled the entry.
 */
const mapErrorToMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, t("storefront.announcements.list_failed"), {
    locale,
  });
};

/** The generated `AnnouncementItem` fields {@link mapAnnouncementItem} reads. */
type RawAnnouncementItem = Pick<
  AnnouncementItem,
  "body" | "createdAt" | "id" | "isRead" | "linkUrl" | "locale" | "title"
>;

const mapAnnouncementItem = (
  item: RawAnnouncementItem,
  requestedLocale: Locale
): MemberAnnouncementItem => ({
  body: item.body,
  createdAt: item.createdAt,
  id: item.id,
  isRead: item.isRead,
  linkUrl: toSafeOperatorLinkUrl(item.linkUrl),
  locale: servedLocaleFrom(item.locale, requestedLocale),
  title: item.title,
});

const mapAnnouncementItems = (
  response: Awaited<ReturnType<typeof apiClient.auth.listAnnouncements>>,
  requestedLocale: Locale
): MemberAnnouncementItem[] =>
  (response.announcements ?? []).map((item) =>
    mapAnnouncementItem(item, requestedLocale)
  );

export interface ListMyAnnouncementsOptions {
  limit?: number;
  /**
   * The reader's locale: the language each announcement is listed in, where it
   * has a translation in it, and the one the failure wording belongs to. Part
   * of the cache key.
   */
  locale: Locale;
  token?: string;
}

/** The list is read signed out as well: a session adds only the read state. */
const listAnnouncementsRpc = async (
  tenantId: string,
  sessionId: string,
  { limit = 20, locale, token = "" }: ListMyAnnouncementsOptions
): Promise<Awaited<ReturnType<typeof apiClient.auth.listAnnouncements>>> =>
  await apiClient.auth.listAnnouncements(
    {
      limit,
      locale,
      token,
      tenant: { tenantId },
    },
    sessionId
      ? buildSessionHeaders(sessionId)
      : await buildClientAddressHeaders()
  );

interface MyAnnouncementsPage {
  announcements: MemberAnnouncementItem[];
  /** Token for the previous page. Empty on the first page. */
  previousToken: string;
  /** Token for the next page. Empty on the last page. */
  nextToken: string;
}

export type ListMyAnnouncementsResult =
  | ({ ok: true } & MyAnnouncementsPage)
  | ({ ok: false; message: string } & MyAnnouncementsPage);

const emptyListPage: MyAnnouncementsPage = {
  announcements: [],
  nextToken: "",
  previousToken: "",
};

/**
 * What crosses the cache boundary is a verdict, never the caught error: an
 * error that leaves a `"use cache"` scope is re-created by React Flight, and a
 * production build withholds its message and drops its `Code`, so past the
 * boundary every failure would classify as unexpected — an unreachable API
 * included.
 */
type CachedListMyAnnouncementsResult = ListMyAnnouncementsResult & {
  unexpected: boolean;
};

const readAnnouncementList = async (
  tenantId: string,
  sid: string,
  options: ListMyAnnouncementsOptions
): Promise<CachedListMyAnnouncementsResult> => {
  "use cache: private";
  cacheTag(announcementsCacheTag(tenantId));
  applyOutsideChangeCacheLife();

  try {
    const response = await listAnnouncementsRpc(tenantId, sid, options);

    return {
      announcements: mapAnnouncementItems(response, options.locale),
      nextToken: response.nextToken ?? "",
      ok: true,
      previousToken: response.previousToken ?? "",
      unexpected: false,
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      ...emptyListPage,
      message: await mapErrorToMessage(error, options.locale),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const listMyAnnouncements = async (
  tenantId: string,
  sessionId: string | undefined,
  options: ListMyAnnouncementsOptions
): Promise<ListMyAnnouncementsResult> => {
  const { unexpected, ...result } = await readAnnouncementList(
    tenantId,
    await resolveAccessToken(sessionId),
    options
  );

  if (unexpected && !result.ok) {
    throw new Error(result.message);
  }

  return result;
};

const announcementInputSchema = z.object({
  announcementId: z.string().trim().pipe(z.uuid()),
  tenantId: tenantIdSchema,
});

/** One announcement as its own page shows it. */
export interface AnnouncementDetail {
  id: string;
  title: string;
  body: string;
  linkUrl: string;
  createdAt: string;
  /** The locale of the translation that was served. */
  locale: Locale;
  /** Every locale the announcement has a translation in, the served one included. */
  publishedLocales: readonly Locale[];
}

/** The detail as the reader it was read for sees it, with their read state. */
export interface MyAnnouncementDetail extends AnnouncementDetail {
  isRead: boolean;
}

/**
 * The generated `AnnouncementItem` fields a detail keeps. The read state is
 * left out: {@link getAnnouncement} is read without a session.
 */
type AnnouncementDetailFields = Pick<
  AnnouncementItem,
  "body" | "createdAt" | "id" | "linkUrl" | "locale" | "title"
>;

const toAnnouncementDetail = (
  item: AnnouncementDetailFields,
  locales: readonly string[] | undefined,
  requestedLocale: Locale
): AnnouncementDetail => {
  const servedLocale = servedLocaleFrom(item.locale, requestedLocale);

  return {
    body: item.body,
    createdAt: item.createdAt,
    id: item.id,
    linkUrl: item.linkUrl,
    locale: servedLocale,
    publishedLocales: publishedLocalesFrom(locales, servedLocale),
    title: item.title,
  };
};

/**
 * Like the list read, this hands a verdict across the cache boundary rather
 * than the caught error. `"unauthenticated"` is kept apart from a bug so the
 * caller can send the reader back through sign-in instead of to an error
 * screen, and `"unavailable"` — a failure the API classified, such as an
 * unreachable API — apart from a missing row, so the page can say the read
 * failed instead of that the announcement does not exist.
 */
type CachedGetMyAnnouncementResult =
  | { failure: "unauthenticated" | "unexpected" }
  | { failure: "unavailable"; message: string }
  | { value: MyAnnouncementDetail | null };

const readMyAnnouncement = async (
  tenantId: string,
  announcementId: string,
  locale: Locale,
  sid: string
): Promise<CachedGetMyAnnouncementResult> => {
  "use cache: private";
  cacheTag(announcementsCacheTag(tenantId));
  applyOutsideChangeCacheLife();

  if (!sid) {
    return { value: null };
  }

  try {
    const response = await apiClient.auth.getAnnouncement(
      {
        announcementId,
        locale,
        tenant: { tenantId },
      },
      buildSessionHeaders(sid)
    );

    if (!response.announcement) {
      return { value: null };
    }

    return {
      value: {
        ...toAnnouncementDetail(
          response.announcement,
          response.locales,
          locale
        ),
        isRead: response.announcement.isRead,
      },
    };
  } catch (error) {
    dropFailedCacheEntry();

    if (isUnauthenticatedRpcError(error)) {
      return { failure: "unauthenticated" };
    }

    if (rpcErrorDisposition(error) === "unexpected") {
      return { failure: "unexpected" };
    }

    if (isMissingResourceRpcError(error)) {
      return { value: null };
    }

    const t = await getMessagesFor(locale);

    return {
      failure: "unavailable",
      message: rpcErrorMessage(
        error,
        t("storefront.announcements.read_failed"),
        { locale }
      ),
    };
  }
};

const readMyAnnouncementFor = async (
  tenantId: string,
  announcementId: string,
  locale: Locale,
  sessionId?: string
): Promise<CachedGetMyAnnouncementResult> => {
  const parsed = announcementInputSchema.safeParse({
    announcementId,
    tenantId,
  });

  if (!parsed.success) {
    // Same null as a missing row: a malformed id is not a distinct outcome.
    return { value: null };
  }

  return readMyAnnouncement(
    parsed.data.tenantId,
    parsed.data.announcementId,
    locale,
    await resolveAccessToken(sessionId)
  );
};

/**
 * Rebuilt here, outside the cache scope, so the `Code` that sends the reader
 * back through sign-in survives a production build.
 */
const throwMyAnnouncementFailure = (
  failure: "unauthenticated" | "unexpected"
): never => {
  if (failure === "unauthenticated") {
    throw new ConnectError(
      "announcement read rejected the session",
      Code.Unauthenticated
    );
  }

  throw new Error("Could not read the announcement.");
};

/**
 * Session-authorized get-by-id. A form-supplied `linkUrl` is not a substitute.
 *
 * `null` is a missing row, and `ok: false` a failure the API classified.
 * A session the API rejects is thrown as an `Unauthenticated` `ConnectError`,
 * rebuilt here outside the cache scope, so `withPublicSessionReauth` sends the
 * reader to sign in again; an unexpected failure is thrown as a plain error.
 */
export const getMyAnnouncement = async (
  tenantId: string,
  announcementId: string,
  locale: Locale,
  sessionId?: string
): Promise<CachedReadResult<MyAnnouncementDetail | null>> => {
  const result = await readMyAnnouncementFor(
    tenantId,
    announcementId,
    locale,
    sessionId
  );

  if ("value" in result) {
    return { ok: true, value: result.value };
  }

  if (result.failure === "unavailable") {
    return { message: result.message, ok: false };
  }

  return throwMyAnnouncementFailure(result.failure);
};

/**
 * One announcement in `locale`, else the tenant default's translation, else
 * its oldest — the page `/announcements/<id>` shows.
 *
 * It names no reader, so one entry serves every visitor: an announcement is the
 * tenant's word to everyone who opens the site, and read state belongs to the
 * list. A missing, malformed, or other-tenant id is `ok: true` with `null`, and
 * so is a targeted announcement, which the API answers only to the readers it
 * was sent to; a failed read is `ok: false`.
 */
export const getAnnouncement = async (
  tenantId: string,
  announcementId: string,
  locale: Locale
): Promise<CachedReadResult<AnnouncementDetail | null>> => {
  "use cache: remote";

  const parsed = announcementInputSchema.safeParse({
    announcementId,
    tenantId,
  });

  if (!parsed.success) {
    return { ok: true, value: null };
  }

  cacheTag(announcementsCacheTag(parsed.data.tenantId));

  try {
    const response = await apiClient.auth.getAnnouncement({
      locale,
      announcementId: parsed.data.announcementId,
      tenant: { tenantId: parsed.data.tenantId },
    });

    if (!response.announcement) {
      return { ok: true, value: null };
    }

    return {
      ok: true,
      value: toAnnouncementDetail(
        response.announcement,
        response.locales,
        locale
      ),
    };
  } catch (error) {
    if (isMissingResourceRpcError(error)) {
      return { ok: true, value: null };
    }

    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.announcements.read_failed")
    );
  }
};

/**
 * The announcement `/announcements/<id>` shows to whoever opened it: the
 * shared {@link getAnnouncement} first, and the reader's own
 * {@link getMyAnnouncement} only when that answers nothing and `signedIn` says
 * there is a session to ask with.
 *
 * The shared read keeps every public announcement on one cache entry, so only
 * a targeted one — or an id that is no announcement at all — costs a signed-in
 * reader the private round trip. A failure the API classified is `ok: false`
 * from either read, so an outage is never told to the reader as a missing
 * announcement; a rejected session and an unexpected failure of the second
 * read throw as {@link getMyAnnouncement} documents.
 */
export const getAnnouncementForReader = async (
  tenantId: string,
  announcementId: string,
  locale: Locale,
  signedIn: boolean
): Promise<CachedReadResult<AnnouncementDetail | null>> => {
  const shared = await getAnnouncement(tenantId, announcementId, locale);

  if (!shared.ok || shared.value || !signedIn) {
    return shared;
  }

  const result = await readMyAnnouncementFor(tenantId, announcementId, locale);

  if ("value" in result) {
    return { ok: true, value: result.value };
  }

  if (result.failure === "unavailable") {
    return { message: result.message, ok: false };
  }

  return throwMyAnnouncementFailure(result.failure);
};

/** Whether the write went through, and what to tell the reader when it did not. */
export type MarkAnnouncementsResult =
  | { message: string; ok: false }
  | { ok: true };

export const markAnnouncementAsRead = async (
  tenantId: string,
  announcementId: string,
  locale: Locale,
  sessionId?: string
): Promise<MarkAnnouncementsResult> => {
  const [t, sid] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(sessionId),
  ]);

  if (!sid) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.auth.markAnnouncementAsRead(
      {
        announcementId,
        tenant: { tenantId },
      },
      buildSessionHeaders(sid)
    );

    return { ok: true };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("storefront.announcements.mark_read_failed"),
        { locale }
      ),
      ok: false,
    };
  }
};

export const markAllAnnouncementsAsRead = async (
  tenantId: string,
  locale: Locale,
  sessionId?: string
): Promise<MarkAnnouncementsResult> => {
  const [t, sid] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(sessionId),
  ]);

  if (!sid) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.auth.markAllAnnouncementsAsRead(
      {
        tenant: { tenantId },
      },
      buildSessionHeaders(sid)
    );

    return { ok: true };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("storefront.announcements.mark_all_read_failed"),
        { locale }
      ),
      ok: false,
    };
  }
};

/** What the banner above every page shows, and the link it carries. */
export interface PinnedAnnouncement {
  id: string;
  title: string;
  body: string;
  linkUrl: string;
  /** The locale of the translation the title and body were taken from. */
  locale: Locale;
}

/**
 * The banner above every page, which is the same announcement for every reader
 * and is therefore cached once per tenant rather than per session.
 *
 * It is a tag of its own because it goes stale on its own schedule: the console
 * drops it when an operator pins or unpins one, the
 * `ticker.expire_pinned_announcements` job when a pinned window closes, and the
 * `ticker.deliver_announcements` job when a scheduled pinned announcement goes
 * out (`server/cmd/publira/README.md`). Aiming the first two at the
 * announcements tag would rebuild every reader's inbox for a band that has
 * nothing to do with it.
 */
export const pinnedAnnouncementCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:announcements:pinned`;

/**
 * The announcement the tenant has pinned right now, in `locale` or the
 * translation it falls back to, or null when it has none.
 *
 * Unlike the inbox reads this one names no reader — the API answers it without
 * a session — so one entry per language serves every visitor of a tenant and
 * the band above the page costs no round trip per request. What makes the
 * entry stale is a pin, an unpin, or the window closing, and each of those drops
 * {@link pinnedAnnouncementCacheTag} from the side that knows it happened.
 *
 * A read that fails answers null: the banner is an addition to the page rather
 * than part of it, and a site that cannot say what is pinned should show the
 * page rather than an apology above it — an unexpected failure included,
 * which is reported in the log rather than thrown.
 *
 * The failure is classified here, inside the cache scope, and never handed out.
 * An error that leaves a `"use cache"` scope loses its `Code` and has its
 * message withheld in production, so past this point an unreachable API reads
 * as unexpected too — and the banner renders on every page under `(site)`,
 * where a throw replaces the whole site with the locale segment's error screen.
 */
export const getPinnedAnnouncement = async (
  tenantId: string,
  locale: Locale
): Promise<PinnedAnnouncement | null> => {
  "use cache: remote";

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId) {
    return null;
  }

  cacheTag(pinnedAnnouncementCacheTag(normalizedTenantId));

  try {
    const response = await apiClient.auth.getPinnedAnnouncement({
      locale,
      tenant: { tenantId: normalizedTenantId },
    });

    if (!response.announcement) {
      return null;
    }

    const { body, id, linkUrl, title } = response.announcement;

    return {
      body,
      id,
      linkUrl,
      title,
      locale: servedLocaleFrom(response.announcement.locale, locale),
    };
  } catch (error) {
    if (!isExpectedNullableRpcError(error)) {
      console.warn("[web-storefront] getPinnedAnnouncement failed", error);
    }

    dropFailedCacheEntry();

    return null;
  }
};
