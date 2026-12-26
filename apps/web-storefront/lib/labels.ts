import { isMissingResourceRpcError } from "@publira/api-client/errors";
import { ClientSurface } from "@publira/api-client/public/types";
import type { Locale } from "@publira/i18n";
import type { CachedReadResult } from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { apiClient } from "./api-client";
import {
  labelsCacheTag,
  toEyeCatchImageVariants,
  toSeriesListItem,
} from "./catalog";
import type { EyeCatchImageVariant, SeriesListItem } from "./catalog";
import { getMessagesFor } from "./messages";
import { seriesListCacheTag } from "./published-tag-table";
import { localizedReadFailure } from "./read-failure";

/**
 * The related series one label page lists. The page, its metadata, and the
 * label's Open Graph card all read the first page with it, so the three share
 * one `"use cache"` entry and one RPC.
 */
export const LABEL_SERIES_PAGE_SIZE = 20;

export interface PublishedLabelDetail {
  id: string;
  name: string;
  seriesCount: number;
  eyeCatchImageUpdatedAt?: string;
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  series: SeriesListItem[];
  /** Token for the previous series page. Empty on the first page. */
  previousToken: string;
  /** Token for the next series page. Empty on the last page. */
  nextToken: string;
}

/**
 * `ok: true` with a `null` value when the label does not exist or belongs to
 * another tenant — the server returns `not_found` or `permission_denied` for
 * those and the public site must not tell them apart.
 *
 * `ok: false` when the fetch itself failed. Neither case throws: a `"use cache"`
 * fill that throws fails the whole request.
 *
 * Related series are one cursor page. Pass the previous response's token to
 * move; the first call (empty token) is enough to render the label.
 */
export const getPublishedLabelDetail = async (
  tenantId: string,
  labelId: string,
  {
    limit = 20,
    locale,
    token = "",
  }: { limit?: number; locale: Locale; token?: string }
): Promise<CachedReadResult<PublishedLabelDetail | null>> => {
  "use cache";

  const normalizedTenantId = tenantId.trim();
  const normalizedLabelId = labelId.trim();
  cacheTag(labelsCacheTag(normalizedTenantId));
  cacheTag(seriesListCacheTag(normalizedTenantId));

  let response: Awaited<
    ReturnType<typeof apiClient.catalog.getPublishedLabelDetail>
  >;

  try {
    response = await apiClient.catalog.getPublishedLabelDetail({
      limit,
      locale,
      token,
      publicId: normalizedLabelId,
      surface: ClientSurface.WEB,
      tenant: { tenantId: normalizedTenantId },
    });
  } catch (error) {
    if (isMissingResourceRpcError(error)) {
      return { ok: true, value: null };
    }

    const t = await getMessagesFor(locale);

    return localizedReadFailure(
      error,
      locale,
      t("storefront.labels.detail_failed")
    );
  }

  const publicId = response.label?.publicId?.trim() ?? "";

  if (!response.label || publicId.length === 0) {
    return { ok: true, value: null };
  }

  return {
    ok: true,
    value: {
      eyeCatchImageUpdatedAt:
        response.label.eyeCatchImageUpdatedAt || undefined,
      eyeCatchImageVariants: toEyeCatchImageVariants(
        response.label.eyeCatchImageVariants
      ),
      id: publicId,
      name: (response.label.name ?? "").trim(),
      nextToken: response.nextToken ?? "",
      previousToken: response.previousToken ?? "",
      series: (response.series ?? []).flatMap((series) =>
        (series.publicId?.trim() ?? "").length > 0
          ? [toSeriesListItem(series)]
          : []
      ),
      seriesCount: response.label.publishedSeriesCount ?? 0,
    },
  };
};
