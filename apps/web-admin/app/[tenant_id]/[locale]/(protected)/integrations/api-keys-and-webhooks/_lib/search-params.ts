import type { SearchParamValue } from "@publira/utils/search-params";
import {
  searchParamCursorToken,
  searchParamEnum,
} from "@publira/utils/search-params";
import { z } from "zod";

import type { CursorPageHrefs, CursorPageTokens } from "#lib/cursor-page";
import { buildQueryString } from "#lib/query-string";

/** The statuses the delivery list can be narrowed to; `""` lists every one. */
export const DELIVERY_STATUS_FILTERS = ["failed", "dead"] as const;

export type DeliveryStatusFilter = (typeof DELIVERY_STATUS_FILTERS)[number];

/**
 * Where each list on the screen is paged to. The key list and the delivery
 * list page on their own, so each keeps its own token and a link that moves
 * one carries the other.
 */
export interface ApiKeysAndWebhooksSearchParams {
  /** The page of the key list. */
  keysToken: string;
  /** The status the delivery list is narrowed to. */
  status: DeliveryStatusFilter | "";
  /** The page of the delivery list. */
  token: string;
}

/**
 * An unknown status falls back to every delivery rather than 404ing the
 * whole page: the keys and the endpoints above the list do not depend on it.
 */
const searchParamsSchema = z.object({
  keys_token: searchParamCursorToken(),
  status: searchParamEnum(DELIVERY_STATUS_FILTERS, { fallback: "" }),
  token: searchParamCursorToken(),
});

export const parseApiKeysAndWebhooksSearchParams = (input: {
  keys_token?: SearchParamValue;
  status?: SearchParamValue;
  token?: SearchParamValue;
}): ApiKeysAndWebhooksSearchParams => {
  const parsed = searchParamsSchema.parse(input);

  return {
    keysToken: parsed.keys_token,
    status: parsed.status,
    token: parsed.token,
  };
};

const listQuery = (params: ApiKeysAndWebhooksSearchParams): string =>
  buildQueryString({
    keys_token: params.keysToken,
    status: params.status,
    token: params.token,
  }) || "?";

/**
 * The query string of the delivery list under `status`, on the page `token`
 * names, with the key list left on its page. A new status starts again from
 * the first page, since a token belongs to the filter it was issued under.
 */
export const deliveryListQuery = (
  current: Pick<ApiKeysAndWebhooksSearchParams, "keysToken">,
  status: ApiKeysAndWebhooksSearchParams["status"],
  token = ""
): string => listQuery({ keysToken: current.keysToken, status, token });

export const deliveryPageHrefs = (
  current: ApiKeysAndWebhooksSearchParams,
  { nextToken, previousToken }: CursorPageTokens
): CursorPageHrefs => ({
  nextHref: nextToken
    ? deliveryListQuery(current, current.status, nextToken)
    : undefined,
  previousHref: previousToken
    ? deliveryListQuery(current, current.status, previousToken)
    : undefined,
});

export const apiKeyPageHrefs = (
  current: ApiKeysAndWebhooksSearchParams,
  { nextToken, previousToken }: CursorPageTokens
): CursorPageHrefs => ({
  nextHref: nextToken
    ? listQuery({ ...current, keysToken: nextToken })
    : undefined,
  previousHref: previousToken
    ? listQuery({ ...current, keysToken: previousToken })
    : undefined,
});
