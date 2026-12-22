import { rpcErrorMessage } from "@publira/api-client/error-messages";
import { rpcErrorDisposition } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import {
  SHARED_READ_CACHE_LIFE,
  apiClient,
  withServiceHeaders,
} from "./api-client";
import { verifyPlatformSession } from "./auth-session";
import type { CachedRead } from "./cached-read";
import { settleCachedRead } from "./cached-read";
import { getLocale } from "./locale";
import { getMessagesFor } from "./messages";

export interface PlatformDashboardRecentEvent {
  action: string;
  at: string;
  eventType: string;
  /** The public id of the tenant, operator, or reader the event is about. */
  target: string;
  /**
   * The name of what `target` identifies, empty from a server of the release
   * before `target_name`.
   */
  targetName: string;
}

export interface PlatformDashboardSummary {
  activeTenants: number;
  pendingEndUsers: number;
  recentEvents: PlatformDashboardRecentEvent[];
  suspendedTenants: number;
  totalTenants: number;
}

export type GetPlatformDashboardSummaryResult =
  | { ok: true; summary: PlatformDashboardSummary }
  | { ok: false; message: string };

const normalizeRecentEventsLimit = (value?: number): number => {
  if (value === undefined || !Number.isFinite(value)) {
    return 10;
  }

  return Math.max(1, Math.min(50, Math.trunc(value)));
};

/**
 * The tag the dashboard read is filed under, cleared by every write that moves
 * a tenant count, the pending end-user count, or a recent event.
 */
export const platformDashboardCacheTag = "platform:dashboard";

const getPlatformDashboardSummaryForLocale = async (
  locale: Locale,
  recentEventsLimit: number
): Promise<CachedRead<GetPlatformDashboardSummaryResult>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformDashboardCacheTag);

  try {
    const response = await apiClient.dashboard.getDashboardSummary(
      { recentEventsLimit },
      withServiceHeaders()
    );

    return {
      ok: true,
      summary: {
        activeTenants: response.activeTenants,
        pendingEndUsers: response.pendingEndUsers,
        recentEvents: (response.recentEvents ?? []).map((event) => ({
          action: event.action,
          at: event.at,
          eventType: event.eventType,
          target: event.target,
          targetName: event.targetName,
        })),
        suspendedTenants: response.suspendedTenants,
        totalTenants: response.totalTenants,
      },
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the dashboard comes back as
    // soon as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("platform.dashboard.list_failed"), {
        locale,
      }),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The platform's tenant counts, pending end users, and recent events.
 *
 * Read with the service credential: the summary is the same for every
 * operator, so one entry serves all of them.
 */
export const getPlatformDashboardSummary = async (
  input: { recentEventsLimit?: number } = {}
): Promise<GetPlatformDashboardSummaryResult> => {
  await verifyPlatformSession();

  return settleCachedRead(
    await getPlatformDashboardSummaryForLocale(
      await getLocale(),
      normalizeRecentEventsLimit(input.recentEventsLimit)
    )
  );
};
