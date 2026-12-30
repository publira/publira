import type { AdminEpisodeCampaignPrice } from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorCode,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { verifyAdminPageSession } from "./admin-page-session";
import {
  apiClient,
  withServiceHeaders,
  withSessionHeaders,
} from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { episodePublicationCacheTag, episodesCacheTag } from "./episode";
import { getMessagesFor } from "./messages";
import { getAccessToken } from "./session";

/**
 * A scheduled period during which one episode's permanent copy sells for
 * `price` rather than for the episode's own.
 */
export interface EpisodeCampaignPriceItem {
  id: string;
  episodeId: string;
  episodePublicId: string;
  episodeTitle: string;
  /** In the minor unit of the tenant currency, as an episode's price is. */
  price: number;
  /** RFC 3339. The campaign covers `startsAt` up to but not including `endsAt`. */
  startsAt: string;
  endsAt: string;
}

export type ListEpisodeCampaignPricesResult =
  | { ok: true; campaignPrices: EpisodeCampaignPriceItem[] }
  | { ok: false; message: string };

export type CreateEpisodeCampaignPriceResult =
  | { ok: true; campaignPrice: EpisodeCampaignPriceItem }
  | { ok: false; message: string };

export type CreateSeriesCampaignPricesResult =
  | { ok: true; campaignPrices: EpisodeCampaignPriceItem[] }
  | { ok: false; message: string };

export type DeleteEpisodeCampaignPriceResult =
  | {
      ok: true;
      /** The campaign was gone before this delete reached it. */
      alreadyDeleted: boolean;
    }
  | { ok: false; message: string };

/**
 * The tag every campaign price read is filed under. Every Action that
 * schedules or removes a campaign clears it, so the episode screens show the
 * change.
 */
export const episodeCampaignPricesCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "episode-campaign-prices");

/** The generated fields {@link mapCampaignPrice} reads. */
type RawEpisodeCampaignPrice = Pick<
  AdminEpisodeCampaignPrice,
  | "endsAt"
  | "episodeId"
  | "episodePublicId"
  | "episodeTitle"
  | "id"
  | "price"
  | "startsAt"
>;

const mapCampaignPrice = (
  campaign: RawEpisodeCampaignPrice
): EpisodeCampaignPriceItem => ({
  endsAt: campaign.endsAt,
  episodeId: campaign.episodeId,
  episodePublicId: campaign.episodePublicId,
  episodeTitle: campaign.episodeTitle,
  id: campaign.id,
  price: campaign.price,
  startsAt: campaign.startsAt,
});

/**
 * The wording for a rejected schedule. A failed precondition is the overlap
 * the database refuses, which the editor fixes by choosing another period; a
 * refused price is one that does not undercut the episode's, which only the
 * server can compare, since the episode's price may have changed since the
 * form was rendered.
 */
const mapCreateErrorToMessage = async (
  cause: unknown,
  messages: { fallback: string; priceNotCheaper: string },
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (
    rpcErrorHasFieldViolation(cause, "starts_at") ||
    rpcErrorHasFieldViolation(cause, "ends_at")
  ) {
    return t("admin.series.episodes.period.validation.invalid");
  }

  if (rpcErrorHasFieldViolation(cause, "price")) {
    return messages.priceNotCheaper;
  }

  if (rpcErrorHasFieldViolation(cause, "currency")) {
    return t("admin.price.errors.currency_changed");
  }

  if (rpcErrorHasFieldViolation(cause, "episode_ids")) {
    return t("admin.series.episodes.campaign_prices.errors.episodes_changed");
  }

  return rpcErrorMessage(cause, messages.fallback, {
    locale,
    overrides: {
      "not-found": rpcErrorHasFieldViolation(cause, "episode_id")
        ? t("admin.series.episodes.errors.episode_not_found")
        : t("admin.series.episodes.errors.series_not_found"),
      precondition: t("admin.series.episodes.campaign_prices.errors.overlap"),
    },
  });
};

const listEpisodeCampaignPricesForTenant = async (
  input: { episodeId: string; tenantId: string },
  locale: Locale
): Promise<CachedRead<ListEpisodeCampaignPricesResult>> => {
  "use cache";
  cacheTag(episodeCampaignPricesCacheTag(input.tenantId));
  // The rows carry the episode's title, which an episode write can change.
  cacheTag(episodesCacheTag(input.tenantId));
  // An API key can retitle the episode a row names without this app, and
  // publira server drops this tag when it does.
  cacheTag(episodePublicationCacheTag(input.tenantId));

  const t = await getMessagesFor(locale);

  try {
    const campaignPrices: EpisodeCampaignPriceItem[] = [];

    const walkStop = await forEachPageWithToken(
      async (token, limit) => {
        const response = await apiClient.series.listEpisodeCampaignPrices(
          {
            limit,
            token,
            scope: { case: "episodeId", value: input.episodeId },
            tenant: { tenantId: input.tenantId },
          },
          withServiceHeaders()
        );

        return {
          items: response.campaignPrices ?? [],
          nextToken: response.nextToken ?? "",
        };
      },
      (items) => {
        for (const item of items) {
          campaignPrices.push(mapCampaignPrice(item));
        }
      }
    );

    // A partial list would hide a campaign the editor came here to remove.
    if (walkStop !== "completed") {
      dropFailedCacheEntry();

      return {
        message: t("admin.series.episodes.campaign_prices.list_failed"),
        ok: false,
      };
    }

    return { campaignPrices, ok: true };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(
        error,
        t("admin.series.episodes.campaign_prices.list_failed"),
        { locale }
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * Every campaign price scheduled on one episode, latest start first, the ones
 * already over included until someone deletes them.
 *
 * Read with the service credential: the list is the same for every operator
 * of the tenant, so one entry serves all of them.
 */
export const listEpisodeCampaignPrices = async (input: {
  episodeId: string;
}): Promise<ListEpisodeCampaignPricesResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(
    await listEpisodeCampaignPricesForTenant({ ...input, tenantId }, locale)
  );
};

export const createEpisodeCampaignPrice = async (
  input: {
    tenantId: string;
    episodeId: string;
    price: number;
    /** The currency `price` was read in, which the API checks again. */
    currency: string;
    startsAt: string;
    endsAt: string;
  },
  locale: Locale
): Promise<CreateEpisodeCampaignPriceResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.series.createEpisodeCampaignPrice(
      {
        currency: input.currency,
        endsAt: input.endsAt,
        episodeId: input.episodeId,
        price: input.price,
        startsAt: input.startsAt,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.campaignPrice) {
      return {
        message: t("admin.series.episodes.campaign_prices.create_failed"),
        ok: false,
      };
    }

    return {
      campaignPrice: mapCampaignPrice(response.campaignPrice),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapCreateErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.campaign_prices.create_failed"),
          priceNotCheaper: t(
            "admin.series.episodes.campaign_prices.errors.price_not_cheaper"
          ),
        },
        locale
      ),
      ok: false,
    };
  }
};

/**
 * Schedules one price and period on several episodes of a series in one
 * all-or-nothing call. Unlike a free reading period, a campaign names its
 * episodes: its price has to undercut each one's own.
 */
export const createSeriesCampaignPrices = async (
  input: {
    tenantId: string;
    seriesId: string;
    episodeIds: readonly string[];
    price: number;
    /** The currency `price` was read in, which the API checks again. */
    currency: string;
    startsAt: string;
    endsAt: string;
  },
  locale: Locale
): Promise<CreateSeriesCampaignPricesResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.series.createSeriesCampaignPrices(
      {
        currency: input.currency,
        endsAt: input.endsAt,
        episodeIds: [...input.episodeIds],
        price: input.price,
        seriesId: input.seriesId,
        startsAt: input.startsAt,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      campaignPrices: (response.campaignPrices ?? []).map((campaign) =>
        mapCampaignPrice(campaign)
      ),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapCreateErrorToMessage(
        error,
        {
          fallback: t("admin.series.episodes.campaign_prices.bulk_failed"),
          priceNotCheaper: t(
            "admin.series.episodes.campaign_prices.errors.bulk_price_not_cheaper"
          ),
        },
        locale
      ),
      ok: false,
    };
  }
};

export const deleteEpisodeCampaignPrice = async (
  input: { tenantId: string; campaignPriceId: string },
  locale: Locale
): Promise<DeleteEpisodeCampaignPriceResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.series.deleteEpisodeCampaignPrice(
      {
        campaignPriceId: input.campaignPriceId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return { alreadyDeleted: false, ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);

    // Another operator deleted it first, or an earlier attempt committed and
    // lost its response. Either way the campaign is gone, which is what the
    // delete asked for, so the caller still clears the list that shows it.
    // `NotFound` alone: a refused permission is not a campaign that is gone.
    if (rpcErrorCode(error) === Code.NotFound) {
      return { alreadyDeleted: true, ok: true };
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(
        error,
        t("admin.series.episodes.campaign_prices.delete_failed"),
        { locale }
      ),
      ok: false,
    };
  }
};
