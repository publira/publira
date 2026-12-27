import type { AdminAccessTicket } from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isRpcError,
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { ACCESS_TICKET_STATUSES } from "./access-ticket-shared";
import type {
  AccessTicketItem,
  AccessTicketStatus,
} from "./access-ticket-shared";
import { apiClient, withSessionHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import type { CursorPageOptions, CursorPageTokens } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import { getMessagesFor } from "./messages";
import { getAccessToken } from "./session";

export type { AccessTicketItem } from "./access-ticket-shared";

/** The filters ListAccessTickets takes, each entity by its primary key. */
export type ListAccessTicketsOptions = CursorPageOptions & {
  activeOnly?: boolean;
  episodeId?: string;
  userId?: string;
};

export type ListAccessTicketsResult = CursorPageTokens & {
  message?: string;
  ok: boolean;
  /** The server refused the page token the request carried. */
  rejectedToken?: boolean;
  /** The API rejected the session — the page raises the login redirect. */
  requiresSignIn?: boolean;
  tickets: AccessTicketItem[];
};

export interface IssueAccessTicketInput {
  episodeId: string;
  expiresAt?: string;
  note?: string;
  tenantId: string;
  userId: string;
}

export type IssueAccessTicketResult =
  | {
      /**
       * False when the pair already had a staff ticket: the server hands that
       * ticket back unchanged instead of issuing one.
       */
      created: boolean;
      ok: true;
      ticket: AccessTicketItem;
    }
  | { message: string; ok: false };

export type RevokeAccessTicketResult =
  | { ok: true; ticket: AccessTicketItem }
  | { message: string; ok: false };

/**
 * A ticket names both a user and an episode, so the shared `not-found` wording
 * is not actionable. The code says only `not_found`, while the server
 * identifies the missing request field with `google.rpc.BadRequest` details.
 */
const missingTargetMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasFieldViolation(cause, "user_id")) {
    return t("admin.access_tickets.errors.user_not_found");
  }

  if (rpcErrorHasFieldViolation(cause, "episode_id")) {
    return t("admin.access_tickets.errors.episode_not_found");
  }

  return t("errors.rpc.not_found");
};

const mapErrorMessage = async (
  cause: unknown,
  fallback: string,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, fallback, {
    locale,
    overrides: {
      "not-found": await missingTargetMessage(cause, locale),
      precondition: t("admin.access_tickets.errors.user_not_active"),
    },
  });
};

const accessTicketStatuses: ReadonlySet<string> = new Set(
  ACCESS_TICKET_STATUSES
);

const isAccessTicketStatus = (raw: string): raw is AccessTicketStatus =>
  accessTicketStatuses.has(raw);

/**
 * The stored state, or `active` for a value this build does not know: a ticket
 * whose state cannot be read may still open its episode, and only an active one
 * offers the control that revokes it.
 */
const toAccessTicketStatus = (raw: string): AccessTicketStatus =>
  isAccessTicketStatus(raw) ? raw : "active";

/** The generated `AdminAccessTicket` fields {@link mapTicket} reads. */
type RawAccessTicket = Pick<
  AdminAccessTicket,
  | "createdAt"
  | "episodePublicId"
  | "episodeTitle"
  | "expiresAt"
  | "id"
  | "note"
  | "publicId"
  | "revokedAt"
  | "seriesPublicId"
  | "seriesTitle"
  | "status"
  | "userEmail"
  | "userName"
  | "userPublicId"
>;

const mapTicket = (item: RawAccessTicket): AccessTicketItem => ({
  createdAt: item.createdAt,
  episodePublicId: item.episodePublicId,
  episodeTitle: item.episodeTitle,
  expiresAt: item.expiresAt,
  id: item.id,
  note: item.note,
  publicId: item.publicId,
  revokedAt: item.revokedAt,
  seriesPublicId: item.seriesPublicId,
  seriesTitle: item.seriesTitle,
  status: toAccessTicketStatus(item.status),
  userEmail: item.userEmail,
  userName: item.userName,
  userPublicId: item.userPublicId,
});

/**
 * The tag the access ticket list is cached under. Its rows name the episode
 * each ticket opens, so renaming an episode clears it as well as issuing or
 * revoking a ticket does.
 */
export const accessTicketsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "access-tickets");

const listAccessTicketsForSession = async (
  tenantId: string,
  locale: Locale,
  options: ListAccessTicketsOptions,
  sessionId: string
): Promise<CachedRead<ListAccessTicketsResult>> => {
  "use cache: private";
  cacheTag(accessTicketsCacheTag(tenantId));

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
      tickets: [],
    };
  }

  try {
    const response = await apiClient.accessTickets.listAccessTickets(
      {
        ...cursorPageRequest(options),
        activeOnly: options.activeOnly ?? false,
        episodeId: options.episodeId ?? "",
        tenant: { tenantId },
        userId: options.userId ?? "",
      },
      withSessionHeaders(sessionId)
    );

    return {
      ...cursorPageTokens(response),
      ok: true,
      tickets: response.tickets.map(mapTicket),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: await mapErrorMessage(
        error,
        t("admin.access_tickets.list_failed"),
        locale
      ),
      ok: false,
      rejectedToken:
        Boolean(options.token) && isRpcError(error, Code.InvalidArgument),
      requiresSignIn: isUnauthenticatedRpcError(error),
      tickets: [],
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of the tenant's access tickets, newest first.
 *
 * The rows keep the server's keyset order (`created_at`, `id` descending).
 * Sorting them here would only sort the rows that happen to share a page, which
 * reads as a broken order as soon as the list spans more than one page.
 */
export const listAccessTickets = async (
  tenantId: string,
  locale: Locale,
  options: ListAccessTicketsOptions = {}
): Promise<ListAccessTicketsResult> =>
  settleCachedRead(
    await listAccessTicketsForSession(
      tenantId,
      locale,
      options,
      await getAccessToken()
    )
  );

export const issueAccessTicket = async (
  input: IssueAccessTicketInput,
  locale: Locale
): Promise<IssueAccessTicketResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.accessTickets.issueAccessTicket(
      {
        episodeId: input.episodeId,
        expiresAt: input.expiresAt ?? "",
        note: input.note ?? "",
        tenant: { tenantId: input.tenantId },
        userId: input.userId,
      },
      withSessionHeaders(sessionId)
    );

    if (!response.ticket) {
      return {
        message: t("admin.access_tickets.issue_failed"),
        ok: false,
      };
    }

    return {
      created: response.created,
      ok: true,
      ticket: mapTicket(response.ticket),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorMessage(
        error,
        t("admin.access_tickets.issue_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const revokeAccessTicket = async (
  tenantId: string,
  ticketId: string,
  locale: Locale
): Promise<RevokeAccessTicketResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.accessTickets.revokeAccessTicket(
      {
        accessTicketId: ticketId,
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.ticket) {
      return {
        message: t("admin.access_tickets.revoke_failed"),
        ok: false,
      };
    }

    return {
      ok: true,
      ticket: mapTicket(response.ticket),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorMessage(
        error,
        t("admin.access_tickets.revoke_failed"),
        locale
      ),
      ok: false,
    };
  }
};
