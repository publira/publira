import {
  isExpectedNullableRpcError,
  RPC_ERROR_REASON,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import { ClientSurface } from "@publira/api-client/public/types";
import type { Locale } from "@publira/i18n";
import type { CachedReadResult } from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, buildSessionHeaders } from "./api-client";
import { readerAccessCacheTag } from "./catalog";
import { getMessagesFor } from "./messages";
import { localizedReadFailure } from "./read-failure";

/**
 * Whether the reader's wait-for-free ticket on a series is ready, when it will
 * be when it is not, and which episodes their earlier tickets keep open.
 */
export type WaitFreeTicketState = {
  /** RFC3339 instant each episode a ticket opened locks again, by episode ID. */
  openUntil: ReadonlyMap<string, string>;
} & (
  | { ready: true }
  | {
      /** RFC3339 instant the next ticket is ready. */
      nextAvailableAt: string;
      ready: false;
    }
);

/**
 * The signed-in reader's wait-for-free ticket on one series.
 *
 * `ok: true` with a `null` value when there is nothing to offer this reader: no
 * session, a session the API rejects, a series it no longer shows, or a rule
 * an editor turned off after the series page was cached. The gate then shows
 * no ticket at all, which is what it shows on a series without the rule.
 *
 * `accessToken` is an argument for the reason `getEpisodeViewer` gives, and
 * the entry carries {@link readerAccessCacheTag} so the Action that spends the
 * ticket drops it together with the episode body it opened.
 */
export const getMyWaitFreeTicketState = async (
  tenantId: string,
  seriesId: string,
  accessToken: string,
  locale: Locale
): Promise<CachedReadResult<WaitFreeTicketState | null>> => {
  "use cache: private";

  cacheLife({ stale: 30 });

  const normalizedTenantId = tenantId.trim();
  cacheTag(readerAccessCacheTag(normalizedTenantId));

  if (!accessToken) {
    return { ok: true, value: null };
  }

  let response;

  try {
    response = await apiClient.waitFree.getMyTicketState(
      {
        seriesId: seriesId.trim(),
        surface: ClientSurface.WEB,
        tenant: { tenantId: normalizedTenantId },
      },
      buildSessionHeaders(accessToken)
    );
  } catch (error) {
    if (
      isExpectedNullableRpcError(error) ||
      rpcErrorHasReason(error, RPC_ERROR_REASON.waitFreeNotOffered)
    ) {
      return { ok: true, value: null };
    }

    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.wait_free.state_failed")
    );
  }

  const nextAvailableAt = response.nextAvailableAt?.trim() ?? "";

  const openUntil = new Map(
    (response.openTickets ?? []).map(
      ({ episodeId, expiresAt }) => [episodeId, expiresAt] as const
    )
  );

  return {
    ok: true,
    value: nextAvailableAt
      ? { nextAvailableAt, openUntil, ready: false }
      : { openUntil, ready: true },
  };
};
