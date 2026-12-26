import { rethrowUnclassifiedRpcError } from "@publira/api-client/errors";
import { ClientSurface } from "@publira/api-client/public/types";

import { apiClient, buildSessionHeaders } from "./api-client";
import { resolveAccessToken } from "./session";

export interface EpisodeRead {
  episodeId: string;
  tenantId: string;
}

/**
 * Record that the signed-in member finished reading one episode.
 *
 * A guest is left alone: reaching the last page is not a request to sign in,
 * and there is no anonymous read state to write. The beacon that carries this
 * is sent by every reader who finishes, because the viewer sits in the static
 * shell and cannot ask who is reading without taking it out of there; the
 * session is resolved here instead, where it is authoritative at write time.
 *
 * Whether the write is allowed at all stays with the API, which re-checks
 * publication and paid-body access on the write itself and answers `NotFound`
 * otherwise. It also owns idempotency: a re-read never writes a second row and
 * never moves the first timestamp.
 *
 * Nothing is reported back. The beacon's response is not read by the browser,
 * so an episode that has since been unpublished, an entitlement that has run
 * out, or a session the API rejected are all simply the end of this request.
 * A failure that cannot be classified still propagates, so the Route Handler
 * fails loudly enough to appear in the logs.
 */
export const recordEpisodeRead = async ({
  episodeId,
  tenantId,
}: EpisodeRead): Promise<void> => {
  const accessToken = await resolveAccessToken();

  if (!accessToken) {
    return;
  }

  try {
    await apiClient.episodeRead.markEpisodeAsRead(
      {
        episodeId,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
      },
      buildSessionHeaders(accessToken)
    );
  } catch (error) {
    rethrowUnclassifiedRpcError(error);
  }
};
