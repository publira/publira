import { isUnauthenticatedRpcError } from "@publira/api-client/errors";
import { ClientSurface } from "@publira/api-client/public/types";

import { apiClient, buildSessionHeaders } from "./api-client";
import { resolveAccessToken } from "./session";

/** Read only within the member's Suspense island, outside the public cache. */
export const getMySeriesRating = async (tenantId: string, seriesId: string) => {
  const accessToken = await resolveAccessToken();

  if (!accessToken) {
    return null;
  }

  try {
    const response = await apiClient.rating.getMySeriesRating(
      { seriesId, surface: ClientSurface.WEB, tenant: { tenantId } },
      buildSessionHeaders(accessToken)
    );

    return response.ratedEpisodeCount > 0 ? response.ratingAverage : null;
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      return null;
    }

    throw error;
  }
};
