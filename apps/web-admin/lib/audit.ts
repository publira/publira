import type {
  AdminAuditLog,
  AdminTenantUser,
} from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  exportTooLargeMaxRows,
  isMissingResourceRpcError,
  isRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { endOfDayIsoString, startOfDayIsoString } from "@publira/utils";

import { isUnauthenticatedError } from "./admin-auth-shared";
import { apiClient, withSessionHeaders } from "./api";
import type { CursorPageTokens } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import type { ListFilterIdentifiers } from "./list-filter-target";
import { listFilterIdentifiers, listFilterKey } from "./list-filter-target";
import { getMessagesFor } from "./messages";
import { buildQueryString } from "./query-string";
import { getReader } from "./reader";
import { getAccessToken } from "./session";
import { getTenantDisplayTimeZone } from "./tenant-timezone";

export interface AuditLogItem {
  action: string;
  /** The key's `pbk_` prefix for an entry filed under an API key, else empty. */
  actorApiKeyPrefix: string;
  actorName: string;
  actorRole: string;
  /** The member's primary key, which the actor filter names them by. */
  actorUserId: string;
  actorUserPublicId: string;
  clientIp: string;
  createdAt: string;
  outcome: "failure" | "success" | "unknown";
  reason: string;
  targetId: string;
  targetType: string;
}

export interface AuditLogFilters {
  action?: string;
  /** The actor by primary key. */
  actorUserId?: string;
  createdFrom?: string;
  createdTo?: string;
  limit?: number;
  token?: string;
}

export interface AuditActorCandidate {
  /**
   * The member's primary key. Empty when the previous release's server, which
   * does not send it, answered.
   */
  id: string;
  name: string;
  publicId: string;
  role: string;
}

export type ListAuditActorCandidatesResult =
  | {
      ok: true;
      actors: AuditActorCandidate[];
    }
  | {
      ok: false;
      actors: AuditActorCandidate[];
      message: string;
      /** The API rejected the session — the page raises the login redirect. */
      requiresSignIn: boolean;
    };

export type ListAuditLogsResult = CursorPageTokens &
  (
    | {
        ok: true;
        auditLogs: AuditLogItem[];
      }
    | {
        ok: false;
        auditLogs: AuditLogItem[];
        message: string;
        /** The API refused the page token the request carried. */
        rejectedToken?: boolean;
        /** The API rejected the session — the page raises the login redirect. */
        requiresSignIn: boolean;
      }
  );

const mapErrorToMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, t("admin.audit.list_failed"), {
    locale,
    // Every argument this call takes is a filter, so bad input is a bad filter.
    overrides: {
      "invalid-argument": t("admin.audit.filter_invalid"),
    },
  });
};

/**
 * The `created_from` / `created_to` filters are date-only (`YYYY-MM-DD`) and the
 * API wants RFC3339 instants, so the calendar day has to be pinned to a zone.
 * That zone is the tenant's — the same one the list timestamps render in —
 * never UTC, which would shift the day relative to the day the operator picked.
 */
const normalizeDateStart = (
  value: string | undefined,
  timeZone: string
): string => startOfDayIsoString(value ?? "", timeZone);

const normalizeDateEnd = (
  value: string | undefined,
  timeZone: string
): string => endOfDayIsoString(value ?? "", timeZone);

/** The generated `AdminAuditLog` fields {@link mapAuditLog} reads. */
type RawAuditLog = Pick<
  AdminAuditLog,
  | "action"
  | "actorApiKeyPrefix"
  | "actorName"
  | "actorRole"
  | "actorUserId"
  | "actorUserPublicId"
  | "clientIp"
  | "createdAt"
  | "outcome"
  | "reason"
  | "targetId"
  | "targetType"
>;

const mapAuditLog = (item: RawAuditLog): AuditLogItem => ({
  action: item.action,
  actorApiKeyPrefix: item.actorApiKeyPrefix,
  actorName: item.actorName,
  actorRole: item.actorRole,
  actorUserId: item.actorUserId,
  actorUserPublicId: item.actorUserPublicId,
  clientIp: item.clientIp,
  createdAt: item.createdAt,
  outcome:
    item.outcome === "success" || item.outcome === "failure"
      ? item.outcome
      : "unknown",
  reason: item.reason,
  targetId: item.targetId,
  targetType: item.targetType,
});

/** The generated `AdminTenantUser` fields {@link mapAuditActorCandidate} reads. */
type RawAuditActorCandidate = Pick<
  AdminTenantUser,
  "id" | "name" | "publicId" | "role"
>;

const mapAuditActorCandidate = (
  item: RawAuditActorCandidate
): AuditActorCandidate => ({
  id: item.id,
  name: item.name,
  publicId: item.publicId,
  role: item.role,
});

const mapActorCandidatesErrorToMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, t("admin.audit.actor_list_failed"), {
    locale,
  });
};

/**
 * The tenant's members the actor filter offers, newest first, narrowed to
 * those whose public ID, name, or email contains `query` when it is not empty.
 */
export const listAuditActorCandidates = async (
  tenantId: string,
  locale: Locale,
  options: {
    limit?: number;
    query?: string;
  } = {}
): Promise<ListAuditActorCandidatesResult> => {
  const sessionId = await getAccessToken();

  if (!sessionId) {
    const t = await getMessagesFor(locale);

    return {
      actors: [],
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.users.listTenantUsers(
      {
        limit: options.limit ?? 100,
        query: options.query?.trim() ?? "",
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      actors: (response.users ?? []).map((item) =>
        mapAuditActorCandidate(item)
      ),
      ok: true,
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      actors: [],
      message: await mapActorCandidatesErrorToMessage(error, locale),
      ok: false,
      requiresSignIn: isUnauthenticatedError(error),
    };
  }
};

export type FindAuditActorResult =
  | { ok: true; actor: AuditActorCandidate | undefined }
  | {
      ok: false;
      actor: undefined;
      message: string;
      /** The API rejected the session — the page raises the login redirect. */
      requiresSignIn: boolean;
    };

/**
 * The member the actor filter names, or `undefined` when nobody of the
 * tenant's current members is that one — a former member, or a deleted
 * account, whose entries the log still keeps.
 *
 * The members are searched by `public_id`, the only identifier the search
 * matches, and the one the filter names is picked out by its key, or by an
 * exact `public_id` when the filter names it by that alone: the search also
 * matches names and email addresses that merely contain the ID.
 */
export const findAuditActor = async (
  tenantId: string,
  locale: Locale,
  actor: ListFilterIdentifiers
): Promise<FindAuditActorResult> => {
  if (!actor.publicId) {
    return { actor: undefined, ok: true };
  }

  const result = await listAuditActorCandidates(tenantId, locale, {
    query: actor.publicId,
  });

  if (!result.ok) {
    return {
      actor: undefined,
      message: result.message,
      ok: false,
      requiresSignIn: result.requiresSignIn,
    };
  }

  return {
    actor: result.actors.find((candidate) =>
      actor.id
        ? candidate.id === actor.id
        : candidate.publicId === actor.publicId
    ),
    ok: true,
  };
};

/**
 * The key the audit log is asked by for the actor the filter names. An address
 * written before the filter named actors by key carries a `public_id`, which is
 * read back to the key of the member `member` found, or else of the reader it
 * names. `null` says it names nobody of the tenant, whose entries the log has
 * none of. A `public_id` that could not be read back goes as the key, which the
 * API refuses rather than answering every actor's entries.
 */
export const auditActorKey = async (
  tenantId: string,
  locale: Locale,
  actor: ListFilterIdentifiers,
  member: FindAuditActorResult | undefined
): Promise<string | null> => {
  if (actor.id || !actor.publicId) {
    return actor.id;
  }

  if (member?.ok && member.actor?.id) {
    return member.actor.id;
  }

  const reader = await getReader(tenantId, locale, actor.publicId);

  if (reader.ok) {
    return reader.reader.id;
  }

  return reader.notFound ? null : actor.publicId;
};

export const listAuditLogs = async (
  tenantId: string,
  locale: Locale,
  filters: AuditLogFilters = {}
): Promise<ListAuditLogsResult> => {
  const sessionId = await getAccessToken();

  if (!sessionId) {
    const t = await getMessagesFor(locale);

    return {
      ...emptyCursorPageTokens,
      auditLogs: [],
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const timeZone = await getTenantDisplayTimeZone(tenantId);

    const response = await apiClient.audit.listAuditLogs(
      {
        action: filters.action?.trim() ?? "",
        actorUserId: filters.actorUserId?.trim() ?? "",
        createdFrom: normalizeDateStart(filters.createdFrom, timeZone),
        createdTo: normalizeDateEnd(filters.createdTo, timeZone),
        ...cursorPageRequest({
          limit: filters.limit,
          token: filters.token?.trim(),
        }),
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      ...cursorPageTokens(response),
      auditLogs: (response.auditLogs ?? []).map((item) => mapAuditLog(item)),
      ok: true,
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      ...emptyCursorPageTokens,
      auditLogs: [],
      message: await mapErrorToMessage(error, locale),
      ok: false,
      rejectedToken:
        Boolean(filters.token?.trim()) &&
        isRpcError(error, Code.InvalidArgument),
      requiresSignIn: isUnauthenticatedError(error),
    };
  }
};

/**
 * What one download of the audit log covers: inclusive calendar days of the
 * tenant, narrowed by the list's own filters, an empty one leaving the file
 * unnarrowed. `actor` and `actorPublicId` are the list's `actor` and
 * `actor_public_id` as its address carries them.
 */
export interface AuditLogExport {
  action: string;
  actor: string;
  actorPublicId: string;
  end: string;
  start: string;
}

export type ExportAuditLogsResult =
  | { ok: true; csv: Uint8Array<ArrayBuffer> }
  | { ok: false; reason: "missing" | "signedOut" }
  | { maxRows: number; ok: false; reason: "tooLarge" };

const auditLogExportQuery = (request: AuditLogExport): string =>
  buildQueryString({
    action: request.action,
    actor: request.actor,
    actor_public_id: request.actorPublicId,
    from: request.start,
    to: request.end,
  });

/** The audit log narrowed to what a download covers, as its own links spell it. */
export const auditLogsHref = (request: AuditLogExport): string =>
  `/audit-logs${auditLogExportQuery(request)}`;

/**
 * Where a download is served: the period spelled out rather than left to a
 * default, so the file covers the days the screen named whenever it is opened.
 */
export const auditLogCsvPath = (request: AuditLogExport): string =>
  `/api/v1/audit-logs/csv${auditLogExportQuery(request)}`;

/**
 * Every entry of a period as the CSV the API encodes, byte for byte. A period
 * the API refuses is answered like a caller below tenant admin: there is no
 * such file. One that holds more entries than a file may is told apart, with
 * the bound, so the operator can be told to narrow it.
 */
export const exportAuditLogs = async (
  tenantId: string,
  request: AuditLogExport
): Promise<ExportAuditLogsResult> => {
  const sessionId = await getAccessToken();

  if (!sessionId) {
    return { ok: false, reason: "signedOut" };
  }

  const actor = listFilterIdentifiers(
    request.actor,
    undefined,
    request.actorPublicId
  );

  try {
    const response = await apiClient.audit.exportAuditLogs(
      {
        action: request.action,
        actorUserId: listFilterKey(actor),
        endDate: request.end,
        startDate: request.start,
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return { csv: new Uint8Array(response.csv), ok: true };
  } catch (error) {
    if (isUnauthenticatedError(error)) {
      return { ok: false, reason: "signedOut" };
    }

    const maxRows = exportTooLargeMaxRows(error);

    if (maxRows !== null) {
      return { maxRows, ok: false, reason: "tooLarge" };
    }

    if (
      isMissingResourceRpcError(error) ||
      isRpcError(error, Code.InvalidArgument)
    ) {
      return { ok: false, reason: "missing" };
    }

    throw error;
  }
};
