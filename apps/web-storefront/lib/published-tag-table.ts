import { rpcErrorCode } from "@publira/api-client/errors";
import type { Code } from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
import type { CursorWalkStop } from "@publira/api-client/pagination";
import type { PublishedTag } from "@publira/api-client/public/catalog";
import { ClientSurface } from "@publira/api-client/public/types";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { apiClient } from "./api-client";

/** One tag at least one published series carries, beside how many carry it. */
export interface PublishedTagItem {
  name: string;
  slug: string;
  publishedSeriesCount: number;
}

type RawPublishedTag = Pick<
  PublishedTag,
  "name" | "publishedSeriesCount" | "slug"
>;

const toPublishedTagItem = (tag: RawPublishedTag): PublishedTagItem => ({
  name: tag.name?.trim() ?? "",
  publishedSeriesCount: tag.publishedSeriesCount ?? 0,
  slug: tag.slug ?? "",
});

/**
 * The read of a tenant's tag vocabulary.
 *
 * `complete` is `false` when the walk stopped on its own budget, or on a token
 * it had already seen, before the list ended: the tags it did read are still
 * the tenant's, but a slug missing from them may only be further down the list
 * than the walk got.
 *
 * A failure carries what it takes to word it rather than the words: the entry
 * is keyed by the tenant alone, so it has no locale to write a sentence in.
 * `code` is the RPC code the read failed with, `null` for an error that is not
 * an RPC error.
 */
export type PublishedTagTable =
  | {
      complete: boolean;
      ok: true;
      tags: ReadonlyMap<string, PublishedTagItem>;
    }
  | { code: Code | null; ok: false };

/**
 * Carried by every read whose answer depends on which series are published. It
 * is exported here rather than from `lib/catalog.ts`, which imports this
 * module.
 */
export const seriesListCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:series:list`;

/**
 * Every tag a published series of the tenant carries, by slug.
 *
 * The arguments are the cache key, so the tenant is the only one: a slug in
 * the key would make every distinct slug — including the ones nobody has ever
 * given a tag — read the whole vocabulary again and store an entry of its own.
 * `ListPublishedTags` takes no locale, so the entry does not need one either.
 *
 * The code is classified here, where the `ConnectError` is still intact; one
 * that crossed the `"use cache"` boundary would arrive without it.
 */
export const readPublishedTagTable = async (
  tenantId: string
): Promise<PublishedTagTable> => {
  "use cache";

  const normalizedTenantId = tenantId.trim();
  // The tag the admin console drops when a series changes the tags it carries
  // or whether it is published, which is what adds a tag to this table or
  // takes one out of it.
  cacheTag(seriesListCacheTag(normalizedTenantId));

  const tags = new Map<string, PublishedTagItem>();
  let stop: CursorWalkStop;

  try {
    stop = await forEachPageWithToken(
      async (token, limit) => {
        const response = await apiClient.catalog.listPublishedTags({
          limit,
          token,
          surface: ClientSurface.WEB,
          tenant: { tenantId: normalizedTenantId },
        });

        return {
          items: response.tags ?? [],
          nextToken: response.nextToken ?? "",
        };
      },
      (items) => {
        for (const item of items) {
          const tag = toPublishedTagItem(item);

          tags.set(tag.slug, tag);
        }
      }
    );
  } catch (error) {
    dropFailedCacheEntry();

    return { code: rpcErrorCode(error), ok: false };
  }

  // A walk that stopped part way is kept rather than dropped: the next request
  // would walk the same list into the same stop, so dropping it would repeat
  // the whole walk on every one and still never reach the end, and the tags it
  // did read are as good as the ones a complete walk returns.
  return { ok: true, complete: stop === "completed", tags };
};
