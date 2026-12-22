import { rpcErrorMessage } from "@publira/api-client/error-messages";
import { rpcErrorDisposition } from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
import type { Locale } from "@publira/i18n";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import type { CachedRead } from "./cached-read";
import { settleCachedRead } from "./cached-read";
import { getMessagesFor } from "./messages";
import { publicApiClient } from "./public-api";
import { seriesListCacheTag, seriesPublicationListCacheTag } from "./series";

export type ListTagSuggestionsResult =
  | { ok: true; tagNames: string[] }
  | { ok: false; message: string; tagNames: string[] };

const readTagSuggestions = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<ListTagSuggestionsResult>> => {
  "use cache";
  cacheTag(seriesListCacheTag(tenantId));
  cacheTag(seriesPublicationListCacheTag(tenantId));

  const tagNames: string[] = [];

  try {
    await forEachPageWithToken(
      async (token, limit) => {
        const response = await publicApiClient.catalog.listPublishedTags({
          limit,
          token,
          tenant: { tenantId },
        });

        return {
          items: response.tags ?? [],
          nextToken: response.nextToken ?? "",
        };
      },
      (items) => {
        for (const item of items) {
          const name = item.name?.trim() ?? "";

          if (name.length > 0) {
            tagNames.push(name);
          }
        }
      }
    );

    return { ok: true, tagNames };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the suggestions come back as
    // soon as the public API does, and an unexpected failure is thrown by the
    // caller.
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: rpcErrorMessage(error, t("admin.series.tags_unavailable"), {
        locale,
      }),
      ok: false,
      tagNames: [],
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The tags the tenant's published series already carry, offered on the series
 * form so an editor reuses a tag instead of coining a near-miss of one.
 *
 * There is no admin RPC for this: a tag has no console of its own, it exists
 * because a series carries it, and `ListPublishedTags` is the one list of them.
 * That read needs no session, so it goes through the public API and is cached
 * for everyone rather than per operator. It is filed under the series list's
 * tags: the console's series Actions clear one of them, so a tag coined on one
 * series is offered on the next form the operator opens, and `publira server`
 * drops the other when a series changes without this app.
 *
 * A walk that runs out of budget keeps the tags it did read. The control is a
 * free-text input whose suggestions can never be the whole vocabulary anyway —
 * a tag nobody has used yet is typed, not picked — and a name that matches an
 * existing tag's slug resolves to that tag whether or not it was suggested, so
 * a short list costs an editor a keystroke rather than correctness.
 */
export const listTagSuggestions = async (
  tenantId: string,
  locale: Locale
): Promise<ListTagSuggestionsResult> =>
  settleCachedRead(await readTagSuggestions(tenantId, locale));
