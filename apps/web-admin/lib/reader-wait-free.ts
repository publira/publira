import type {
  ReaderWaitFreeState,
  ReaderWaitFreeTicket,
} from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isRpcError,
  isUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import { apiClient, withSessionHeaders } from "./api-client";
import type { CursorPageOptions, CursorPageTokens } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import { getMessagesFor } from "./messages";
import { getAccessToken } from "./session";

/** An episode a free ticket of the reader's still opens. */
export interface ReaderWaitFreeTicketItem {
  episodeId: string;
  episodePublicId: string;
  episodeTitle: string;
  /** When the episode closes again, as an absolute API timestamp. */
  expiresAt: string;
}

/** Where a reader stands on one series they have used a free ticket on. */
export interface ReaderWaitFreeItem {
  /** When the next ticket is ready. Empty when one is ready now. */
  nextAvailableAt: string;
  /** False once the series stopped offering tickets, so none is coming. */
  offered: boolean;
  openTickets: ReaderWaitFreeTicketItem[];
  seriesId: string;
  seriesPublicId: string;
  seriesTitle: string;
}

export type ListReaderWaitFreeStatesResult = CursorPageTokens &
  (
    | { ok: true; states: ReaderWaitFreeItem[] }
    | {
        message: string;
        ok: false;
        /** The API rejected the session — the page raises the login redirect. */
        requiresSignIn: boolean;
        states: ReaderWaitFreeItem[];
      }
  );

/** The generated `ReaderWaitFreeTicket` fields {@link mapOpenTicket} reads. */
type RawReaderWaitFreeTicket = Pick<
  ReaderWaitFreeTicket,
  "episodeId" | "episodePublicId" | "episodeTitle" | "expiresAt"
>;

/** The generated `ReaderWaitFreeState` fields {@link mapState} reads. */
type RawReaderWaitFreeState = Pick<
  ReaderWaitFreeState,
  | "nextAvailableAt"
  | "offered"
  | "openTickets"
  | "seriesId"
  | "seriesPublicId"
  | "seriesTitle"
>;

const mapOpenTicket = (
  ticket: RawReaderWaitFreeTicket
): ReaderWaitFreeTicketItem => ({
  episodeId: ticket.episodeId,
  episodePublicId: ticket.episodePublicId,
  episodeTitle: ticket.episodeTitle,
  expiresAt: ticket.expiresAt,
});

const mapState = (state: RawReaderWaitFreeState): ReaderWaitFreeItem => ({
  nextAvailableAt: state.nextAvailableAt,
  offered: state.offered,
  openTickets: state.openTickets.map(mapOpenTicket),
  seriesId: state.seriesId,
  seriesPublicId: state.seriesPublicId,
  seriesTitle: state.seriesTitle,
});

/**
 * One page of the series a reader has used a free ticket on, the longest wait
 * first. Not cached: readers use tickets on the storefront, and nothing on
 * that path can drop a cache entry web-admin holds.
 */
export const listReaderWaitFreeStates = async (
  tenantId: string,
  locale: Locale,
  readerId: string,
  options: CursorPageOptions = {}
): Promise<ListReaderWaitFreeStatesResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      ...emptyCursorPageTokens,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
      states: [],
    };
  }

  try {
    const response = await apiClient.users.listReaderWaitFreeStates(
      { ...cursorPageRequest(options), readerId, tenant: { tenantId } },
      withSessionHeaders(sessionId)
    );

    return {
      ...cursorPageTokens(response),
      ok: true,
      states: response.states.map(mapState),
    };
  } catch (error) {
    // The previous release's server has no such RPC, and an install may run
    // it beside this console while it upgrades.
    if (!isRpcError(error, Code.Unimplemented)) {
      rethrowUnclassifiedRpcError(error);
    }

    return {
      ...emptyCursorPageTokens,
      message: rpcErrorMessage(error, t("admin.readers.wait_free_failed"), {
        locale,
      }),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      states: [],
    };
  }
};
